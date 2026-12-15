// Herramientas del agente: cada una valida su entrada con zod y llama a funciones del backend.
// clinicId, paciente y conversación se inyectan desde la conversación; el modelo nunca los elige.
import type Anthropic from '@anthropic-ai/sdk';
import { fromZonedTime } from 'date-fns-tz';
import { z } from 'zod';
import { formatLong, isoInZone } from '../../common/time.js';
import { PrismaService } from '../../prisma.service.js';
import { ClinicService } from '../clinic/clinic.service.js';
import { ProposalsService, type ProposalDetails } from '../proposals/proposals.service.js';
import { SchedulingError, SchedulingService, type Slot } from '../scheduling/scheduling.service.js';

export type ToolContext = { clinicId: string; conversationId: string; patientId: string; timezone: string; now: Date };

/** Efectos de un turno que el canal tiene que reflejar (botones de confirmación, traspaso a humano). */
export type TurnEffects = { proposal: ProposalDetails | null; handedOff: boolean };

const id = z.string().trim().min(1).max(64);
const localDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD');
// Un día entero de 8 horas cada 30 min: si el modelo recibe el día recortado, da por ocupadas las horas que faltan.
const AGENT_MAX_SLOTS = 16;
const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Formato HH:mm de 24 horas');
const instant = z.iso.datetime({ offset: true }).describe('ISO 8601 con desfase, copiado de un startsAt de find_available_slots');

export const toolSchemas = {
  get_clinic_info: z.object({}).describe('Datos de la clínica: nombre, dirección, mapa, horario, formas de pago, seguros y preguntas frecuentes.'),
  list_services: z.object({}).describe('Servicios activos con duración, precio publicado y profesionales que los realizan.'),
  find_available_slots: z
    .object({
      serviceId: id,
      dateFrom: localDay.describe('Primer día (YYYY-MM-DD, hora de la clínica)'),
      dateTo: localDay.describe('Último día inclusive (YYYY-MM-DD); máximo 14 días después de dateFrom'),
      timeFrom: localTime.optional().describe('La cita empieza a esta hora o después (HH:mm). En la tarde: 12:00. Si pide una hora exacta, ponla aquí'),
      timeTo: localTime.optional().describe('La cita empieza antes de esta hora (HH:mm). En la mañana: 12:00'),
      professionalId: id.optional().describe('Solo si el paciente pide a un profesional concreto'),
    })
    .describe('Horarios libres reales para un servicio entre dos fechas, máximo 16. Si hay más, devuelve una muestra repartida: para verlos todos, busca un solo día o usa timeFrom y timeTo.'),
  list_my_appointments: z.object({}).describe('Citas futuras activas del paciente de esta conversación.'),
  propose_booking: z
    .object({
      serviceId: id,
      professionalId: id,
      startsAt: instant,
      patientName: z.string().trim().min(1).max(80).optional().describe('Nombre del paciente, solo si lo dio'),
    })
    .describe('Propone agendar un horario devuelto por find_available_slots. El paciente confirma con un botón; no agenda por sí sola.'),
  propose_reschedule: z
    .object({ appointmentId: id, newStartsAt: instant })
    .describe('Propone mover una cita del paciente a un horario libre del mismo profesional. El paciente confirma con un botón.'),
  propose_cancel: z.object({ appointmentId: id }).describe('Propone cancelar una cita del paciente. El paciente confirma con un botón.'),
  join_waitlist: z
    .object({
      serviceId: id,
      preferredFrom: localDay.optional().describe('Desde qué día le sirve (YYYY-MM-DD), si lo dijo'),
      preferredTo: localDay.optional().describe('Hasta qué día le sirve (YYYY-MM-DD), si lo dijo'),
    })
    .describe('Anota al paciente en la lista de espera de un servicio cuando no hay horario que le sirva. Si se libera un hueco, el sistema se lo ofrece por WhatsApp.'),
  handoff_to_human: z
    .object({ reason: z.enum(['patient_request', 'urgent', 'out_of_scope', 'other']) })
    .describe('Pasa la conversación a una persona del equipo de la clínica. No incluyas síntomas ni datos de salud.'),
} as const;

export type ToolName = keyof typeof toolSchemas;

/** Definiciones para la API de Claude, generadas desde los esquemas zod. */
export const toolDefinitions: Anthropic.Messages.Tool[] = Object.entries(toolSchemas).map(([name, schema]) => {
  const { $schema: _ignored, description, ...input } = z.toJSONSchema(schema) as Record<string, unknown>;
  return { name, description: typeof description === 'string' ? description : '', input_schema: { ...input, type: 'object' } as Anthropic.Messages.Tool.InputSchema };
});

export type ToolOutcome = { result: unknown; isError: boolean };

export class AgentTools {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clinic: ClinicService,
    private readonly scheduling: SchedulingService,
    private readonly proposals: ProposalsService,
  ) {}

  /** Valida y ejecuta. Los errores vuelven al modelo como resultado (is_error) para que reformule, nunca como excepción. */
  async run(name: string, rawInput: unknown, ctx: ToolContext, effects: TurnEffects): Promise<ToolOutcome> {
    if (!isToolName(name)) return fail(`Herramienta desconocida: ${name}`);
    const parsed = toolSchemas[name].safeParse(rawInput ?? {});
    if (!parsed.success) return fail(`Entrada inválida: ${z.prettifyError(parsed.error)}`);
    try {
      return { result: await this.dispatch(name, parsed.data, ctx, effects), isError: false };
    } catch (e) {
      if (!(e instanceof SchedulingError)) throw e;
      return { result: { error: e.message, code: e.code, alternatives: e.alternatives.map((s) => slotView(s, ctx.timezone)) }, isError: true };
    }
  }

  private async dispatch(name: ToolName, input: unknown, ctx: ToolContext, effects: TurnEffects): Promise<unknown> {
    const { clinicId, patientId, conversationId, timezone: tz, now } = ctx;
    switch (name) {
      case 'get_clinic_info': {
        const info = await this.clinic.getInfo(clinicId);
        return { nombre: info.name, direccion: info.address, mapa: info.mapsUrl, zonaHoraria: info.timezone, faq: info.faq };
      }
      case 'list_services':
        return { services: await this.clinic.listServices(clinicId) };
      case 'find_available_slots': {
        const i = toolSchemas.find_available_slots.parse(input);
        const slots = await this.scheduling.findAvailableSlots(clinicId, { ...i, max: AGENT_MAX_SLOTS }, now);
        return { slots: slots.map((s) => slotView(s, tz)), note: slotsNote(slots.length) };
      }
      case 'list_my_appointments': {
        const appts = await this.scheduling.listUpcoming(clinicId, patientId, now);
        return {
          appointments: appts.map((a) => ({
            appointmentId: a.id,
            service: a.service.name,
            professional: a.professional.name,
            startsAt: isoInZone(a.startsAt, tz),
            label: formatLong(a.startsAt, tz),
            status: a.status,
          })),
        };
      }
      case 'propose_booking': {
        const i = toolSchemas.propose_booking.parse(input);
        const p = await this.proposals.proposeBooking(
          clinicId,
          { conversationId, patientId, serviceId: i.serviceId, professionalId: i.professionalId, startsAt: new Date(i.startsAt), patientName: i.patientName },
          now,
        );
        return this.proposed(p, tz, effects);
      }
      case 'propose_reschedule': {
        const i = toolSchemas.propose_reschedule.parse(input);
        const p = await this.proposals.proposeReschedule(clinicId, { conversationId, patientId, appointmentId: i.appointmentId, newStartsAt: new Date(i.newStartsAt) }, now);
        return this.proposed(p, tz, effects);
      }
      case 'propose_cancel': {
        const i = toolSchemas.propose_cancel.parse(input);
        const p = await this.proposals.proposeCancel(clinicId, { conversationId, patientId, appointmentId: i.appointmentId }, now);
        return this.proposed(p, tz, effects);
      }
      case 'join_waitlist': {
        const i = toolSchemas.join_waitlist.parse(input);
        const entry = await this.scheduling.joinWaitlist(clinicId, {
          patientId,
          serviceId: i.serviceId,
          preferredFrom: i.preferredFrom ? fromZonedTime(`${i.preferredFrom}T00:00:00`, tz) : undefined,
          preferredTo: i.preferredTo ? fromZonedTime(`${i.preferredTo}T23:59:59.999`, tz) : undefined,
        });
        return { ok: true, status: entry.status, note: 'Quedó en la lista de espera; si se libera un horario se le avisará por WhatsApp.' };
      }
      case 'handoff_to_human': {
        // Solo cambia el modo. El motivo no se guarda: podría arrastrar datos de salud.
        await this.prisma.conversation.updateMany({ where: { id: conversationId, clinicId }, data: { mode: 'HUMAN', attentionSince: now } });
        effects.handedOff = true;
        return { ok: true, note: 'Una persona del equipo continuará la conversación.' };
      }
    }
  }

  private proposed(p: ProposalDetails, tz: string, effects: TurnEffects) {
    effects.proposal = p;
    return {
      status: 'pending_patient_confirmation',
      note: 'El sistema envía ahora al paciente un mensaje con botones para confirmar. No digas que ya quedó hecho.',
      service: p.serviceName,
      professional: p.professionalName,
      label: formatLong(p.startsAt, tz),
    };
  }
}

const isToolName = (n: string): n is ToolName => Object.hasOwn(toolSchemas, n);
const fail = (error: string): ToolOutcome => ({ result: { error }, isError: true });
const slotsNote = (n: number) =>
  n === 0
    ? 'Sin horarios libres con esos filtros'
    : n === AGENT_MAX_SLOTS
      ? 'Puede haber más horarios libres que estos. Antes de decir que una hora no está disponible, búscala con timeFrom.'
      : undefined;
const slotView = (s: Slot, tz: string) => ({
  startsAt: isoInZone(s.startsAt, tz),
  label: formatLong(s.startsAt, tz),
  professionalId: s.professionalId,
  professionalName: s.professionalName,
});
