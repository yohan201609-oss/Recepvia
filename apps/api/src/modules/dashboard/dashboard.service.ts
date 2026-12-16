// Casos de uso del panel de la clínica. clinicId llega siempre de la sesión (StaffGuard), nunca del cliente.
// Las fechas entran como fecha/hora local de la clínica y se guardan en UTC.
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { normalizePhone } from '../../common/phone.js';
import { formatLong, formatSlot } from '../../common/time.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma.service.js';
import { MessengerService, OutsideWindowError, WINDOW_MS } from '../conversations/messenger.service.js';
import { workingIntervals, type WeeklyHours } from '../scheduling/availability.js';
import { SchedulingError, SchedulingService } from '../scheduling/scheduling.service.js';

const MAX_AGENDA_DAYS = 42;
const THREAD_LIMIT = 100;

export type ServiceInput = { name: string; durationMinutes: number; priceText: string | null; active: boolean; professionalIds: string[] };
export type ProfessionalInput = { name: string; active: boolean; weeklyHours: WeeklyHours };
export type ClinicInput = { name: string; address: string | null; mapsUrl: string | null; faq: Record<string, string> };

@Injectable()
export class DashboardService {
  private readonly log = new Logger(DashboardService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduling: SchedulingService,
    private readonly messenger: MessengerService,
  ) {}

  // --- Hoy y Agenda ---

  /** Citas y bloqueos entre dos fechas locales (inclusive), más lo necesario para crear citas. */
  async agenda(clinicId: string, from: string, to: string) {
    const tz = await this.timezone(clinicId);
    if (to < from || dayDiff(from, to) > MAX_AGENDA_DAYS) throw new SchedulingError('INVALID', 'Rango de fechas inválido');
    const start = fromZonedTime(`${from}T00:00:00`, tz);
    const end = fromZonedTime(`${addDays(to, 1)}T00:00:00`, tz);
    const [appointments, timeOff, professionals, services] = await Promise.all([
      this.prisma.appointment.findMany({
        where: { clinicId, startsAt: { gte: start, lt: end } },
        select: {
          id: true, startsAt: true, endsAt: true, status: true, source: true, confirmedAt: true, professionalId: true,
          patient: { select: { id: true, name: true, phone: true } },
          service: { select: { name: true } },
          professional: { select: { name: true } },
        },
        orderBy: { startsAt: 'asc' },
      }),
      this.prisma.timeOff.findMany({
        where: { clinicId, startsAt: { lt: end }, endsAt: { gt: start } },
        select: { id: true, startsAt: true, endsAt: true, reason: true, professionalId: true, professional: { select: { name: true } } },
        orderBy: { startsAt: 'asc' },
      }),
      this.prisma.professional.findMany({ where: { clinicId, active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.service.findMany({
        where: { clinicId, active: true },
        select: { id: true, name: true, durationMinutes: true, professionals: { select: { professionalId: true } } },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      timezone: tz,
      appointments,
      timeOff,
      professionals,
      services: services.map(({ professionals: ps, ...s }) => ({ ...s, professionalIds: ps.map((p) => p.professionalId) })),
    };
  }

  /** Cita creada por recepción. El paciente se busca o crea por teléfono dentro de la clínica. */
  async createAppointment(
    clinicId: string,
    input: { phone: string; name: string | null; serviceId: string; professionalId: string; date: string; time: string },
    now = new Date(),
  ) {
    const tz = await this.timezone(clinicId);
    const phone = normalizePhone(input.phone);
    if (!phone) throw new SchedulingError('INVALID', 'Teléfono inválido');
    const existing = await this.prisma.patient.findUnique({ where: { clinicId_phone: { clinicId, phone } } });
    // Un número mal escrito no debe renombrar a otro paciente: se avisa en vez de sobrescribir su nombre.
    if (existing?.name && input.name && !sameName(existing.name, input.name))
      throw new SchedulingError('INVALID', `Ese teléfono es de ${existing.name}. Revisa el número, o deja el nombre vacío para agendarle a esa persona.`);

    const slot = { serviceId: input.serviceId, professionalId: input.professionalId, startsAt: fromZonedTime(`${input.date}T${input.time}:00`, tz) };
    // Antes de crear o tocar al paciente: una reserva rechazada no deja pacientes nuevos ni cambia datos.
    await this.scheduling.checkAvailable(clinicId, slot, now);
    const patient = existing ?? (await this.prisma.patient.upsert({ where: { clinicId_phone: { clinicId, phone } }, create: { clinicId, phone, name: input.name }, update: {} }));
    const appointment = await this.scheduling.book(clinicId, { ...slot, patientId: patient.id, source: 'STAFF' }, now);
    if (existing && !existing.name && input.name) await this.prisma.patient.update({ where: { id: existing.id }, data: { name: input.name } });
    return appointment;
  }

  setOutcome(clinicId: string, appointmentId: string, status: 'COMPLETED' | 'NO_SHOW', now = new Date()) {
    return this.scheduling.setOutcome(clinicId, { appointmentId, status }, now);
  }

  /**
   * Cancela desde el panel: dispara la oferta del hueco a la lista de espera igual que si cancelara el paciente,
   * y le avisa por WhatsApp si se puede. `patientNotified: false` → recepción tiene que llamarle.
   */
  async cancel(clinicId: string, appointmentId: string, now = new Date()) {
    const appointment = await this.scheduling.cancel(clinicId, { appointmentId }, now);
    return { ...appointment, patientNotified: await this.notifyCancelled(appointment, now) };
  }

  /** Aviso de cancelación en texto libre: solo dentro de la ventana de 24 h y sin BAJA (no hay plantilla para esto). */
  private async notifyCancelled(appt: { clinicId: string; patientId: string; serviceId: string; startsAt: Date }, now: Date): Promise<boolean> {
    if (appt.startsAt <= now) return false;
    const conv = await this.prisma.conversation.findFirst({
      where: { clinicId: appt.clinicId, patientId: appt.patientId },
      include: { clinic: true, patient: true },
    });
    if (!conv || conv.patient.optOutAt) return false;
    const { clinic, patient, ...conversation } = conv;
    const service = await this.prisma.service.findFirst({ where: { id: appt.serviceId, clinicId: appt.clinicId }, select: { name: true } });
    const text =
      `Hola${patient.name ? ` ${patient.name}` : ''}, tu cita${service ? ` de ${service.name}` : ''} del ${formatLong(appt.startsAt, clinic.timezone)} ` +
      'fue cancelada por la clínica. Si quieres agendar otra, escríbenos por aquí.';
    try {
      await this.messenger.send({ clinic, patient, conversation }, { type: 'text', text }, now);
      return true;
    } catch (e) {
      // La cita ya está cancelada: un envío fallido no la deshace, solo hace que recepción llame.
      if (!(e instanceof OutsideWindowError)) this.log.error(`No se pudo avisar la cancelación de ${appt.patientId}: ${e instanceof Error ? e.message : String(e)}`, e);
      return false;
    }
  }

  /**
   * Bloqueo de horario (vacaciones, almuerzo, reunión). professionalId null = toda la clínica.
   * Si hay citas activas en el tramo se rechaza con la lista, salvo `force`: las citas no se cancelan solas.
   */
  async createTimeOff(clinicId: string, input: { professionalId: string | null; from: string; to: string; reason: string | null; force?: boolean }) {
    const tz = await this.timezone(clinicId);
    const startsAt = fromZonedTime(input.from, tz);
    const endsAt = fromZonedTime(input.to, tz);
    if (endsAt <= startsAt) throw new SchedulingError('INVALID', 'El bloqueo debe terminar después de empezar');
    if (input.professionalId && !(await this.prisma.professional.count({ where: { id: input.professionalId, clinicId } })))
      throw new SchedulingError('NOT_FOUND', 'Profesional no encontrado');
    if (!input.force) {
      const clashes = await this.prisma.appointment.findMany({
        where: {
          clinicId,
          professionalId: input.professionalId ?? undefined,
          status: { in: ['BOOKED', 'CONFIRMED'] },
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        },
        select: { startsAt: true, patient: { select: { name: true, phone: true } } },
        orderBy: { startsAt: 'asc' },
      });
      if (clashes.length) {
        const list = clashes.slice(0, 5).map((a) => `${formatSlot(a.startsAt, tz)} (${a.patient.name ?? a.patient.phone})`);
        const more = clashes.length > 5 ? ` y ${clashes.length - 5} más` : '';
        throw new SchedulingError(
          'SLOT_TAKEN',
          `${clashes.length === 1 ? 'Hay 1 cita' : `Hay ${clashes.length} citas`} en ese horario: ${list.join('; ')}${more}. ` +
            `${clashes.length === 1 ? 'Muévela o cancélala' : 'Muévelas o cancélalas'} primero, o marca "Bloquear aunque haya citas" (no se cancelan solas).`,
        );
      }
    }
    return this.prisma.timeOff.create({ data: { clinicId, professionalId: input.professionalId, startsAt, endsAt, reason: input.reason } });
  }

  async deleteTimeOff(clinicId: string, id: string) {
    const { count } = await this.prisma.timeOff.deleteMany({ where: { id, clinicId } });
    if (!count) throw new NotFoundException('Bloqueo no encontrado');
  }

  // --- Conversaciones ---

  /** Conversaciones recientes; primero las que esperan a una persona, de la que más lleva esperando a la que menos. */
  async conversations(clinicId: string) {
    const rows = await this.prisma.conversation.findMany({
      where: { clinicId },
      select: {
        id: true, mode: true, lastInboundAt: true, attentionSince: true,
        patient: { select: { name: true, phone: true } },
        messages: { select: { direction: true, body: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
      },
      orderBy: { lastInboundAt: { sort: 'desc', nulls: 'last' } },
      take: 100,
    });
    return rows
      .map(({ messages: [last], ...c }) => ({
        ...c,
        needsHuman: c.attentionSince !== null,
        lastMessage: last ? { direction: last.direction, preview: last.body.slice(0, 80), at: last.createdAt } : null,
      }))
      .sort((a, b) => Number(b.needsHuman) - Number(a.needsHuman) || (a.needsHuman ? +a.attentionSince! - +b.attentionSince! : 0));
  }

  /** Cuántas conversaciones esperan a una persona, para el aviso del menú. */
  pendingCount(clinicId: string) {
    return this.prisma.conversation.count({ where: { clinicId, attentionSince: { not: null } } });
  }

  async conversation(clinicId: string, id: string, now = new Date()) {
    const c = await this.prisma.conversation.findFirst({
      where: { id, clinicId },
      select: {
        id: true, mode: true, lastInboundAt: true, attentionSince: true, patientId: true,
        patient: { select: { name: true, phone: true, optOutAt: true } },
        messages: { select: { id: true, direction: true, type: true, body: true, createdAt: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: THREAD_LIMIT },
      },
    });
    if (!c) throw new NotFoundException('Conversación no encontrada');
    const upcoming = await this.scheduling.listUpcoming(clinicId, c.patientId, now);
    return {
      ...c,
      messages: c.messages.reverse(),
      windowOpen: !!c.lastInboundAt && +now - +c.lastInboundAt < WINDOW_MS,
      upcoming: upcoming.map((a) => ({ id: a.id, startsAt: a.startsAt, status: a.status, service: a.service.name, professional: a.professional.name })),
    };
  }

  /** HUMAN: el agente deja de responder y el equipo lleva la conversación. AGENT: se le devuelve. */
  async setMode(clinicId: string, id: string, mode: 'AGENT' | 'HUMAN') {
    // Devolverla al agente la da por atendida; tomar el control no: el paciente sigue esperando una respuesta.
    const data = mode === 'AGENT' ? { mode, attentionSince: null } : { mode };
    const { count } = await this.prisma.conversation.updateMany({ where: { id, clinicId }, data });
    if (!count) throw new NotFoundException('Conversación no encontrada');
  }

  /** Responder desde el panel toma el control de la conversación. Fuera de la ventana de 24 h falla (OutsideWindowError). */
  async reply(clinicId: string, id: string, text: string, now = new Date()) {
    const conversation = await this.prisma.conversation.findFirst({ where: { id, clinicId }, include: { clinic: true, patient: true } });
    if (!conversation) throw new NotFoundException('Conversación no encontrada');
    const { clinic, patient, ...conv } = conversation;
    await this.messenger.send({ clinic, patient, conversation: conv }, { type: 'text', text }, now);
    await this.prisma.conversation.updateMany({ where: { id, clinicId }, data: { mode: 'HUMAN', attentionSince: null } });
  }

  // --- Configuración ---

  async config(clinicId: string) {
    const [clinic, services, professionals] = await Promise.all([
      this.prisma.clinic.findUniqueOrThrow({ where: { id: clinicId }, select: { name: true, timezone: true, address: true, mapsUrl: true, faq: true } }),
      this.prisma.service.findMany({
        where: { clinicId },
        select: { id: true, name: true, durationMinutes: true, priceText: true, active: true, professionals: { select: { professionalId: true } } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.professional.findMany({ where: { clinicId }, select: { id: true, name: true, active: true, weeklyHours: true }, orderBy: { name: 'asc' } }),
    ]);
    return {
      clinic,
      services: services.map(({ professionals: ps, ...s }) => ({ ...s, professionalIds: ps.map((p) => p.professionalId) })),
      professionals,
    };
  }

  async updateClinic(clinicId: string, input: ClinicInput) {
    await this.prisma.clinic.update({ where: { id: clinicId }, data: input });
  }

  /** Crea (id null) o edita un servicio y reemplaza qué profesionales lo hacen. */
  async saveService(clinicId: string, id: string | null, input: ServiceInput) {
    const { professionalIds, ...data } = input;
    const ids = [...new Set(professionalIds)];
    if ((await this.prisma.professional.count({ where: { clinicId, id: { in: ids } } })) !== ids.length)
      throw new NotFoundException('Profesional no encontrado');
    return this.prisma.$transaction(async (tx) => {
      const service = id
        ? await tx.service.update({ where: { id, clinicId }, data }).catch(notFound('Servicio no encontrado'))
        : await tx.service.create({ data: { ...data, clinicId } });
      await tx.professionalService.deleteMany({ where: { serviceId: service.id } });
      await tx.professionalService.createMany({ data: ids.map((professionalId) => ({ professionalId, serviceId: service.id })) });
      return service;
    });
  }

  saveProfessional(clinicId: string, id: string | null, input: ProfessionalInput) {
    return id
      ? this.prisma.professional.update({ where: { id, clinicId }, data: input }).catch(notFound('Profesional no encontrado'))
      : this.prisma.professional.create({ data: { ...input, clinicId } });
  }

  // --- Resultados ---

  /**
   * Métricas por mes (zona de la clínica), los últimos `months` meses incluido el actual:
   * citas del agente (y cuántas se pidieron con la clínica cerrada), confirmación, inasistencias, lista de espera y
   * tiempo de respuesta. Con la tasa de inasistencias que la clínica tenía antes de Recepvia, para comparar.
   */
  async results(clinicId: string, now = new Date(), months = 6) {
    const { timezone: tz, baselineNoShowRate } = await this.prisma.clinic.findUniqueOrThrow({ where: { id: clinicId }, select: { timezone: true, baselineNoShowRate: true } });
    const keys = lastMonths(formatInTimeZone(now, tz, 'yyyy-MM'), months);
    const since = fromZonedTime(`${keys[0]}-01T00:00:00`, tz);
    const [appointments, professionals, turns] = await Promise.all([
      // ponytail: se agrega en memoria; con miles de citas al mes, pasar a GROUP BY en SQL.
      this.prisma.appointment.findMany({
        where: { clinicId, OR: [{ startsAt: { gte: since } }, { createdAt: { gte: since } }] },
        select: { source: true, status: true, startsAt: true, createdAt: true, confirmedAt: true },
      }),
      this.prisma.professional.findMany({ where: { clinicId }, select: { weeklyHours: true } }),
      // Cada vez que el paciente escribe tras una respuesta (el primer mensaje de su turno) y la primera respuesta
      // que recibe después, sea del asistente o del equipo.
      this.prisma.$queryRaw<{ asked: Date; answered: Date | null }[]>`
        WITH m AS (
          SELECT msg."conversationId", msg.direction, msg."createdAt",
                 lag(msg.direction) OVER (PARTITION BY msg."conversationId" ORDER BY msg."createdAt", msg.id) AS prev
          FROM "Message" msg JOIN "Conversation" c ON c.id = msg."conversationId"
          WHERE c."clinicId" = ${clinicId} AND msg."createdAt" >= ${since}
        )
        SELECT m."createdAt" AS asked,
               (SELECT min(o."createdAt") FROM "Message" o
                 WHERE o."conversationId" = m."conversationId" AND o.direction = 'OUT' AND o."createdAt" >= m."createdAt") AS answered
        FROM m WHERE m.direction = 'IN' AND m.prev IS DISTINCT FROM 'IN'`,
    ]);
    const hours = professionals.flatMap((p) => asWeeklyHours(p.weeklyHours));
    const isOpen = (d: Date) => {
      const day = formatInTimeZone(d, tz, 'yyyy-MM-dd');
      return workingIntervals(hours, day, day, tz).some((i) => i.start <= d && d < i.end);
    };
    const month = (d: Date) => formatInTimeZone(d, tz, 'yyyy-MM');

    const rows = keys.map((key) => {
      const created = appointments.filter((a) => month(a.createdAt) === key);
      const held = appointments.filter((a) => month(a.startsAt) === key && a.status !== 'CANCELLED');
      const agent = created.filter((a) => a.source === 'WHATSAPP_AGENT');
      const confirmed = held.filter((a) => a.confirmedAt).length;
      const completed = held.filter((a) => a.status === 'COMPLETED').length;
      const noShows = held.filter((a) => a.status === 'NO_SHOW').length;
      return {
        month: key,
        bookedByAgent: agent.length,
        bookedByAgentAfterHours: agent.filter((a) => !isOpen(a.createdAt)).length,
        appointments: held.length,
        confirmed,
        confirmationRate: rate(confirmed, held.length),
        completed,
        noShows,
        noShowRate: rate(noShows, completed + noShows),
        recoveredFromWaitlist: created.filter((a) => a.source === 'WAITLIST').length,
        // Mediana en segundos de los turnos respondidos ese mes (la media se dispara con una sola respuesta tardía).
        responseSeconds: median(turns.filter((t) => t.answered && month(t.asked) === key).map((t) => (+t.answered! - +t.asked) / 1000)),
      };
    });
    return { baselineNoShowRate, months: rows };
  }

  /** Tasa de inasistencias (%) que la clínica tenía antes de Recepvia; null para borrarla. */
  async setBaseline(clinicId: string, noShowRate: number | null) {
    await this.prisma.clinic.update({ where: { id: clinicId }, data: { baselineNoShowRate: noShowRate } });
  }

  private async timezone(clinicId: string) {
    const c = await this.prisma.clinic.findUniqueOrThrow({ where: { id: clinicId }, select: { timezone: true } });
    return c.timezone;
  }
}

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Mismo nombre salvo mayúsculas, tildes y espacios. */
const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').localeCompare(b.trim().replace(/\s+/g, ' '), 'es', { sensitivity: 'base' }) === 0;
const dayDiff = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
const rate = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null); // porcentaje con un decimal
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = xs.toSorted((a, b) => a - b);
  const mid = s.length >> 1;
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
};

/** "2030-03" y los meses anteriores, del más antiguo al actual. */
function lastMonths(current: string, n: number): string[] {
  const [y, m] = current.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

function asWeeklyHours(v: Prisma.JsonValue): WeeklyHours {
  return Array.isArray(v) ? (v as WeeklyHours) : [];
}

const notFound = (message: string) => (e: unknown) => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw new NotFoundException(message);
  throw e;
};
