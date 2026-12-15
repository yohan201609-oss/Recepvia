// Recibe mensajes normalizados, los guarda y decide la ruta: opt-out, botón determinista, humano o agente.
import { Injectable, Logger } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import { formatLong } from '../../common/time.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma.service.js';
import { AgentService } from '../agent/agent.service.js';
import type { InboundMessage } from '../channels/whatsapp/webhook.js';
import { ProposalsService, type ConfirmResult, type ProposalDetails } from '../proposals/proposals.service.js';
import { SchedulingError, SchedulingService, type Slot } from '../scheduling/scheduling.service.js';
import { decodeAction, encodeAction, formatSlot, type Action } from './actions.js';
import { MessengerService, type ConversationContext } from './messenger.service.js';

const OPT_OUT = new Set(['BAJA', 'STOP', 'NO MAS']);
const OPT_IN = 'ALTA';
const DAY = 86_400_000;

/** "No más!" → "NO MAS": mayúsculas, sin tildes ni signos. */
const normalize = (s = '') =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N} ]/gu, '').trim().replace(/\s+/g, ' ').toUpperCase();

@Injectable()
export class ConversationsService {
  private readonly log = new Logger(ConversationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduling: SchedulingService,
    private readonly messenger: MessengerService,
    private readonly agent: AgentService,
    private readonly proposals: ProposalsService,
  ) {}

  async handleInbound(msg: InboundMessage, now = new Date()): Promise<void> {
    const clinic = await this.prisma.clinic.findUnique({ where: { waPhoneNumberId: msg.phoneNumberId } });
    if (!clinic) return this.log.warn(`Mensaje para un phone_number_id sin clínica: ${msg.phoneNumberId}`);
    const clinicId = clinic.id;
    const receivedAt = new Date(msg.timestamp);

    // El worker procesa de a uno (concurrencia 1), así que buscar y crear no compite consigo mismo.
    const patient =
      (await this.prisma.patient.findUnique({ where: { clinicId_phone: { clinicId, phone: msg.from } } })) ??
      (await this.prisma.patient.create({ data: { clinicId, phone: msg.from, name: msg.profileName } }));
    const conversation = await this.prisma.conversation.upsert({
      where: { clinicId_patientId: { clinicId, patientId: patient.id } },
      create: { clinicId, patientId: patient.id, lastInboundAt: receivedAt },
      update: { lastInboundAt: receivedAt },
    });

    try {
      await this.prisma.message.create({
        data: { conversationId: conversation.id, direction: 'IN', type: msg.kind, body: msg.text ?? msg.payload ?? '', waMessageId: msg.waMessageId },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // reintento de Meta: ya procesado
      throw e;
    }

    const ctx: ConversationContext = { clinic, patient, conversation };
    // También para pacientes que creó la clínica en el panel. optInAt se guarda tras enviar: si el envío falla, se repite en el próximo mensaje.
    if (!patient.optInAt) {
      await this.reply(ctx, privacyNotice(clinic.name));
      await this.prisma.patient.update({ where: { id: patient.id }, data: { optInAt: receivedAt } });
    }

    const command = msg.kind === 'text' ? normalize(msg.text) : '';
    if (OPT_OUT.has(command)) {
      await this.prisma.patient.update({ where: { id: patient.id }, data: { optOutAt: now } });
      return this.reply(ctx, `Listo, no te enviaremos más recordatorios. Si cambias de opinión, escribe ${OPT_IN}.`);
    }
    if (command === OPT_IN) {
      await this.prisma.patient.update({ where: { id: patient.id }, data: { optOutAt: null, optInAt: now } });
      return this.reply(ctx, 'Listo, volverás a recibir tus recordatorios de citas.');
    }

    const action = msg.payload ? decodeAction(msg.payload) : null;
    if (action) return this.onAction(ctx, action, now); // los botones funcionan aunque un humano lleve la conversación

    if (conversation.mode === 'HUMAN') {
      // El equipo lo ve en el panel como pendiente; si ya lo estaba, se conserva desde cuándo espera.
      await this.prisma.conversation.updateMany({ where: { id: conversation.id, attentionSince: null }, data: { attentionSince: receivedAt } });
      return;
    }
    if (msg.kind === 'unsupported') return this.reply(ctx, 'Por ahora solo puedo leer mensajes de texto. ¿En qué te ayudo?');

    // Texto libre (o un botón que no es nuestro, con su título) → agente de IA.
    if (msg.text?.trim()) return this.runAgent(ctx, msg.text, now);
  }

  private async runAgent(ctx: ConversationContext, text: string, now: Date): Promise<void> {
    let reply;
    try {
      reply = await this.agent.respond(ctx, text, now);
    } catch (e) {
      this.log.error(`Fallo del agente (conversación ${ctx.conversation.id}): ${e instanceof Error ? e.message : String(e)}`, e);
      return this.reply(ctx, 'Disculpa, ahora mismo no puedo responder. ¿Quieres que te comunique con alguien del equipo?');
    }
    if (reply.text) await this.reply(ctx, reply.text);
    if (reply.proposal) await this.sendProposal(ctx, reply.proposal);
  }

  /** Mensaje con botones: lo único que ejecuta una propuesta del agente es pulsar "Confirmar". */
  private async sendProposal(ctx: ConversationContext, p: ProposalDetails): Promise<void> {
    const tz = ctx.clinic.timezone;
    const when = formatLong(p.startsAt, tz);
    const ok = encodeAction({ action: 'PROPOSAL_OK', proposalId: p.id });
    const no = encodeAction({ action: 'PROPOSAL_NO', proposalId: p.id });
    const content =
      p.kind === 'BOOK'
        ? { text: `¿Te agendo ${p.serviceName} con ${p.professionalName} el ${when}?`, buttons: [{ id: ok, title: 'Confirmar' }, { id: no, title: 'Cambiar' }] }
        : p.kind === 'RESCHEDULE'
          ? {
              text: `¿Muevo tu cita de ${p.serviceName} del ${formatLong(p.previousStartsAt ?? p.startsAt, tz)} al ${when}?`,
              buttons: [{ id: ok, title: 'Confirmar' }, { id: no, title: 'Cambiar' }],
            }
          : { text: `¿Cancelo tu cita de ${p.serviceName} del ${when}?`, buttons: [{ id: ok, title: 'Sí, cancelar' }, { id: no, title: 'No, mantenerla' }] };
    await this.messenger.send(ctx, { type: 'buttons', ...content });
  }

  private async onProposalConfirmed(ctx: ConversationContext, r: ConfirmResult): Promise<void> {
    const tz = ctx.clinic.timezone;
    switch (r.outcome) {
      case 'DONE':
      case 'ALREADY_DONE': {
        const appt = r.appointment;
        if (!appt) return this.reply(ctx, 'Eso ya quedó listo. ¿Te ayudo con algo más?');
        const when = formatLong(appt.startsAt, tz);
        const again = r.outcome === 'ALREADY_DONE';
        if (r.kind === 'CANCEL') return this.reply(ctx, again ? 'Tu cita ya estaba cancelada.' : 'Listo, tu cita fue cancelada. Si quieres agendar otra, escríbenos.');
        if (r.kind === 'RESCHEDULE') return this.reply(ctx, again ? `Tu cita ya quedó para el ${when}.` : `Listo, tu cita quedó para el ${when}.`);
        return this.reply(ctx, again ? `Tu cita ya está agendada para el ${when}.` : `¡Listo! Tu cita quedó agendada para el ${when}.`);
      }
      case 'IN_PROGRESS':
        return this.reply(ctx, 'Estamos procesando tu confirmación, un momento.');
      case 'SLOT_TAKEN':
        return this.offerProposals(ctx, r.alternatives, 'Ese horario se acaba de ocupar. Estos siguen libres:');
      case 'EXPIRED':
        if (r.kind === 'CANCEL') return this.reply(ctx, 'Esa solicitud venció. Si aún quieres cancelar, escríbenos.');
        return this.offerProposals(ctx, r.alternatives, 'Esa propuesta venció. Estos horarios siguen libres:');
      case 'NOT_ACTIVE':
        return this.reply(ctx, 'Esa opción ya no está vigente. Cuéntame qué necesitas y te ayudo.');
    }
  }

  /** Lista de horarios ya validados; elegir una fila confirma ese horario. */
  private async offerProposals(ctx: ConversationContext, items: ProposalDetails[], text: string): Promise<void> {
    if (!items.length) return this.reply(ctx, 'No veo horarios libres cerca de esa fecha. Escríbenos qué día te conviene y te ayudamos.');
    await this.messenger.send(ctx, {
      type: 'list',
      text,
      button: 'Ver horarios',
      rows: items.map((p) => ({
        id: encodeAction({ action: 'PROPOSAL_OK', proposalId: p.id }),
        title: formatSlot(p.startsAt, ctx.clinic.timezone),
        description: p.professionalName,
      })),
    });
  }

  private async onAction(ctx: ConversationContext, a: Action, now: Date): Promise<void> {
    const clinicId = ctx.clinic.id;
    const patientId = ctx.patient.id;
    const tz = ctx.clinic.timezone;
    try {
      switch (a.action) {
        case 'CONFIRM': {
          const appt = await this.scheduling.confirm(clinicId, { appointmentId: a.appointmentId, patientId }, now);
          return this.reply(ctx, `¡Gracias! Tu cita del ${formatSlot(appt.startsAt, tz)} queda confirmada.`);
        }
        case 'CHANGE': {
          const appt = await this.scheduling.getActiveAppointment(clinicId, { appointmentId: a.appointmentId, patientId });
          const slots = await this.scheduling.findAvailableSlots(
            clinicId,
            {
              serviceId: appt.serviceId,
              professionalId: appt.professionalId,
              dateFrom: formatInTimeZone(now, tz, 'yyyy-MM-dd'),
              dateTo: formatInTimeZone(new Date(+now + 7 * DAY), tz, 'yyyy-MM-dd'),
            },
            now,
          );
          return this.offerSlots(ctx, appt.id, slots, '¿Qué horario te queda mejor?');
        }
        case 'RESCHEDULE': {
          const appt = await this.scheduling.reschedule(clinicId, { appointmentId: a.appointmentId, newStartsAt: a.startsAt, patientId }, now);
          return this.reply(ctx, `Listo, tu cita quedó para el ${formatSlot(appt.startsAt, tz)}.`);
        }
        case 'CANCEL': {
          await this.scheduling.cancel(clinicId, { appointmentId: a.appointmentId, patientId }, now);
          return this.reply(ctx, 'Tu cita fue cancelada. Si quieres agendar otra, escríbenos.');
        }
        case 'PROPOSAL_OK': {
          const r = await this.proposals.confirm(clinicId, { proposalId: a.proposalId, patientId }, now);
          return this.onProposalConfirmed(ctx, r);
        }
        case 'PROPOSAL_NO': {
          const r = await this.proposals.reject(clinicId, { proposalId: a.proposalId, patientId }, now);
          if (!r.rejected) return this.reply(ctx, 'Esa opción ya no está vigente. Cuéntame qué necesitas y te ayudo.');
          if (r.kind === 'CANCEL') return this.reply(ctx, 'Perfecto, mantenemos tu cita.');
          return this.reply(ctx, 'Claro. ¿Qué otro día u horario te conviene?');
        }
        case 'WAITLIST': {
          const appt = await this.scheduling.takeWaitlistOffer(clinicId, { entryId: a.entryId, patientId, professionalId: a.professionalId, startsAt: a.startsAt }, now);
          return this.reply(ctx, `¡Listo! Te agendamos para el ${formatSlot(appt.startsAt, tz)}.`);
        }
      }
    } catch (e) {
      if (!(e instanceof SchedulingError)) throw e;
      if (e.code === 'SLOT_TAKEN' && a.action === 'RESCHEDULE')
        return this.offerSlots(ctx, a.appointmentId, e.alternatives, 'Ese horario se acaba de ocupar. Estos siguen libres:');
      if (e.code === 'SLOT_TAKEN' && a.action === 'WAITLIST')
        return this.reply(ctx, 'Lo sentimos, ese espacio ya lo tomó otra persona. Te mantenemos en la lista de espera.');
      return this.reply(ctx, 'No encontré esa cita o ese horario ya no está disponible. ¿Quieres que te comunique con alguien del equipo?');
    }
  }

  private offerSlots(ctx: ConversationContext, appointmentId: string, slots: Slot[], text: string) {
    if (!slots.length) return this.reply(ctx, 'No veo horarios libres en los próximos días. Escríbenos qué día te conviene y te ayudamos.');
    return this.messenger.send(ctx, {
      type: 'list',
      text,
      button: 'Ver horarios',
      rows: [
        ...slots.map((s) => ({
          id: encodeAction({ action: 'RESCHEDULE', appointmentId, startsAt: s.startsAt }),
          title: formatSlot(s.startsAt, ctx.clinic.timezone),
          description: s.professionalName,
        })),
        { id: encodeAction({ action: 'CANCEL', appointmentId }), title: 'Cancelar cita' },
      ],
    }).then(() => undefined);
  }

  private async reply(ctx: ConversationContext, text: string): Promise<void> {
    await this.messenger.send(ctx, { type: 'text', text });
  }
}

// Pendiente de revisión legal antes de producción (CLAUDE.md §11).
const privacyNotice = (clinicName: string) =>
  `Hola, soy el asistente de ${clinicName}. Usamos tus datos solo para gestionar tus citas, conforme a la Ley 172-13. ` +
  'Si no quieres recibir recordatorios, escribe BAJA.';
