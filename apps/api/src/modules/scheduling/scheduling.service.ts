// Dominio de agenda. No conoce WhatsApp ni el agente: recibe ids ya resueltos y siempre filtra por clinicId.
import { Injectable, Logger } from '@nestjs/common';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { Prisma, type Appointment, type BookingSource } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma.service.js';
import { fits, slotStarts, spread, subtract, workingIntervals, type Interval, type WeeklyHours } from './availability.js';

const ACTIVE = ['BOOKED', 'CONFIRMED'] as const;
const MAX_SLOTS = 6;
const STEP_MINUTES = 30; // ponytail: paso fijo; hacerlo configurable por clínica si alguna lo pide
const MAX_RANGE_DAYS = 14;
const DAY = 86_400_000;

export type Slot = { startsAt: Date; endsAt: Date; professionalId: string; professionalName: string };

export class SchedulingError extends Error {
  constructor(
    readonly code: 'NOT_FOUND' | 'INVALID' | 'OUTSIDE_HOURS' | 'SLOT_TAKEN',
    message: string,
    readonly alternatives: Slot[] = [],
  ) {
    super(message);
  }
}

type Professional = { id: string; name: string; weeklyHours: Prisma.JsonValue };

/**
 * Cambio en la agenda, para quien quiera reaccionar (recordatorios, lista de espera) sin que el dominio lo conozca.
 * `previous`: al reprogramar, el horario que quedó libre.
 */
export type AppointmentChange = {
  type: 'BOOKED' | 'RESCHEDULED' | 'CANCELLED';
  appointment: Appointment;
  previous?: { startsAt: Date; endsAt: Date };
  now: Date;
};
export type AppointmentListener = (change: AppointmentChange) => Promise<void>;

@Injectable()
export class SchedulingService {
  private readonly log = new Logger(SchedulingService.name);
  private readonly listeners: AppointmentListener[] = [];

  constructor(private readonly prisma: PrismaService) {}

  /** Suscribe a los cambios de citas. Los errores del suscriptor se registran y no deshacen el cambio. */
  onChange(listener: AppointmentListener) {
    this.listeners.push(listener);
  }

  /**
   * Hasta `max` (6) horarios libres para un servicio entre dos fechas locales (YYYY-MM-DD, inclusive), en orden.
   * Si hay más, se reparten por todo el rango; con `near`, son los más cercanos a ese instante.
   * timeFrom/timeTo (HH:mm locales): la cita empieza a partir de timeFrom y antes de timeTo.
   */
  async findAvailableSlots(
    clinicId: string,
    input: { serviceId: string; dateFrom: string; dateTo: string; professionalId?: string; timeFrom?: string; timeTo?: string; near?: Date; max?: number },
    now = new Date(),
  ): Promise<Slot[]> {
    const { dateFrom, dateTo, timeFrom = '00:00', timeTo = '24:00', near, max = MAX_SLOTS } = input;
    if (!isDate(dateFrom) || !isDate(dateTo) || dateTo < dateFrom) throw new SchedulingError('INVALID', 'Rango de fechas inválido');
    if (Date.parse(dateTo) - Date.parse(dateFrom) > MAX_RANGE_DAYS * DAY)
      throw new SchedulingError('INVALID', `El rango no puede pasar de ${MAX_RANGE_DAYS} días`);

    const { tz, service } = await this.context(clinicId, input.serviceId);
    const professionals = await this.prisma.professional.findMany({
      where: { clinicId, active: true, id: input.professionalId, services: { some: { serviceId: service.id } } },
      orderBy: { name: 'asc' },
    });

    const working = new Map(professionals.map((p) => [p.id, workingIntervals(hoursOf(p), dateFrom, dateTo, tz)]));
    const all = [...working.values()].flat();
    if (!all.length) return [];
    const range = { start: new Date(Math.min(...all.map((i) => +i.start))), end: new Date(Math.max(...all.map((i) => +i.end))) };
    const busy = await this.busy(clinicId, professionals.map((p) => p.id), range);

    // Por cada hora de inicio basta un profesional disponible (el primero por nombre).
    const byStart = new Map<number, Slot>();
    for (const p of professionals) {
      const free = subtract(working.get(p.id) ?? [], busy(p.id));
      for (const start of slotStarts(free, service.durationMinutes, STEP_MINUTES, now)) {
        const time = formatInTimeZone(start, tz, 'HH:mm');
        if (time >= timeFrom && time < timeTo && !byStart.has(+start))
          byStart.set(+start, { startsAt: start, endsAt: plusMinutes(start, service.durationMinutes), professionalId: p.id, professionalName: p.name });
      }
    }
    const slots = [...byStart.values()].sort((a, b) => +a.startsAt - +b.startsAt);
    if (!near) return spread(slots, max);
    const distance = (s: Slot) => Math.abs(+s.startsAt - +near);
    return slots.sort((a, b) => distance(a) - distance(b)).slice(0, max).sort((a, b) => +a.startsAt - +b.startsAt);
  }

  async book(
    clinicId: string,
    input: { patientId: string; serviceId: string; professionalId: string; startsAt: Date; source: BookingSource },
    now = new Date(),
  ): Promise<Appointment> {
    const { tz, service } = await this.context(clinicId, input.serviceId);
    const patient = await this.prisma.patient.findFirst({ where: { id: input.patientId, clinicId } });
    if (!patient) throw new SchedulingError('NOT_FOUND', 'Paciente no encontrado');
    const professional = await this.professional(clinicId, input.professionalId, service.id);

    const endsAt = plusMinutes(input.startsAt, service.durationMinutes);
    await this.assertBookable(clinicId, tz, professional, service.id, input.startsAt, endsAt, now);

    let appointment: Appointment;
    try {
      appointment = await this.locked(professional.id, (tx) =>
        tx.appointment.create({
          data: {
            clinicId,
            patientId: patient.id,
            professionalId: professional.id,
            serviceId: service.id,
            startsAt: input.startsAt,
            endsAt,
            source: input.source,
          },
        }),
      );
    } catch (e) {
      throw await this.translate(e, clinicId, tz, professional.id, service.id, input.startsAt);
    }
    await this.emit({ type: 'BOOKED', appointment, now });
    return appointment;
  }

  /** Mueve una cita activa. Si se pasa patientId, la cita debe ser suya. Vuelve a BOOKED: hay que reconfirmar. */
  async reschedule(
    clinicId: string,
    input: { appointmentId: string; newStartsAt: Date; patientId?: string },
    now = new Date(),
  ): Promise<Appointment> {
    const appt = await this.prisma.appointment.findFirst({
      where: { id: input.appointmentId, clinicId, patientId: input.patientId, status: { in: [...ACTIVE] } },
      include: { service: true, professional: true },
    });
    if (!appt) throw new SchedulingError('NOT_FOUND', 'Cita no encontrada');
    const tz = await this.timezone(clinicId);

    const endsAt = plusMinutes(input.newStartsAt, appt.service.durationMinutes);
    await this.assertBookable(clinicId, tz, appt.professional, appt.serviceId, input.newStartsAt, endsAt, now);

    let appointment: Appointment;
    try {
      // El UPDATE exige que siga activa: si se canceló mientras tanto, P2025 → NOT_FOUND.
      appointment = await this.locked(appt.professionalId, (tx) =>
        tx.appointment.update({
          where: { id: appt.id, clinicId, status: { in: [...ACTIVE] } },
          data: { startsAt: input.newStartsAt, endsAt, status: 'BOOKED', confirmedAt: null },
        }),
      );
    } catch (e) {
      throw await this.translate(e, clinicId, tz, appt.professionalId, appt.serviceId, input.newStartsAt);
    }
    await this.emit({ type: 'RESCHEDULED', appointment, previous: { startsAt: appt.startsAt, endsAt: appt.endsAt }, now });
    return appointment;
  }

  /** Cancela una cita activa. Si se pasa patientId, la cita debe ser suya. */
  async cancel(clinicId: string, input: { appointmentId: string; patientId?: string }, now = new Date()): Promise<Appointment> {
    let appointment: Appointment;
    try {
      appointment = await this.prisma.appointment.update({
        where: { id: input.appointmentId, clinicId, patientId: input.patientId, status: { in: [...ACTIVE] } },
        data: { status: 'CANCELLED', cancelledAt: now },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')
        throw new SchedulingError('NOT_FOUND', 'Cita no encontrada');
      throw e;
    }
    await this.emit({ type: 'CANCELLED', appointment, now });
    return appointment;
  }

  /**
   * Resultado de una cita ya empezada, desde el panel: COMPLETED o NO_SHOW. Sirve también para corregir el
   * NO_SHOW automático. Solo citas que ya empezaron: marcar una futura liberaría su hueco sin cancelarla.
   */
  async setOutcome(clinicId: string, input: { appointmentId: string; status: 'COMPLETED' | 'NO_SHOW' }, now = new Date()): Promise<Appointment> {
    const appt = await this.prisma.appointment.findFirst({
      where: { id: input.appointmentId, clinicId, status: { in: [...ACTIVE, 'COMPLETED', 'NO_SHOW'] } },
    });
    if (!appt) throw new SchedulingError('NOT_FOUND', 'Cita no encontrada');
    if (appt.startsAt > now) throw new SchedulingError('INVALID', 'La cita todavía no ha empezado');
    return this.prisma.appointment.update({ where: { id: appt.id }, data: { status: input.status } });
  }

  /** Confirma una cita activa del paciente (repetir el botón es inocuo). */
  async confirm(clinicId: string, input: { appointmentId: string; patientId: string }, now = new Date()): Promise<Appointment> {
    try {
      return await this.prisma.appointment.update({
        where: { id: input.appointmentId, clinicId, patientId: input.patientId, status: { in: [...ACTIVE] } },
        data: { status: 'CONFIRMED', confirmedAt: now },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')
        throw new SchedulingError('NOT_FOUND', 'Cita no encontrada');
      throw e;
    }
  }

  async getActiveAppointment(clinicId: string, input: { appointmentId: string; patientId?: string }): Promise<Appointment> {
    const appt = await this.prisma.appointment.findFirst({
      where: { id: input.appointmentId, clinicId, patientId: input.patientId, status: { in: [...ACTIVE] } },
    });
    if (!appt) throw new SchedulingError('NOT_FOUND', 'Cita no encontrada');
    return appt;
  }

  /**
   * Comprueba, sin escribir, que un horario se puede reservar (jornada, bloqueos y citas activas).
   * Sirve para validar propuestas antes de pedir confirmación; la reserva real sigue protegida por no_overlap.
   * `excludeAppointmentId`: al reprogramar, la propia cita no cuenta como ocupada.
   */
  async checkAvailable(
    clinicId: string,
    input: { serviceId: string; professionalId: string; startsAt: Date; excludeAppointmentId?: string },
    now = new Date(),
  ): Promise<Slot> {
    const { tz, service } = await this.context(clinicId, input.serviceId);
    const professional = await this.professional(clinicId, input.professionalId, service.id);
    const endsAt = plusMinutes(input.startsAt, service.durationMinutes);
    await this.assertBookable(clinicId, tz, professional, service.id, input.startsAt, endsAt, now);
    const clash = await this.prisma.appointment.findFirst({
      where: {
        clinicId,
        professionalId: professional.id,
        status: { in: [...ACTIVE] },
        startsAt: { lt: endsAt },
        endsAt: { gt: input.startsAt },
        id: input.excludeAppointmentId ? { not: input.excludeAppointmentId } : undefined,
      },
      select: { id: true },
    });
    if (clash)
      throw new SchedulingError('SLOT_TAKEN', 'Ese horario ya está ocupado', await this.alternatives(clinicId, tz, professional.id, service.id, input.startsAt));
    return { startsAt: input.startsAt, endsAt, professionalId: professional.id, professionalName: professional.name };
  }

  /** Citas activas futuras del paciente, con nombre de servicio y profesional. */
  listUpcoming(clinicId: string, patientId: string, now = new Date()) {
    return this.prisma.appointment.findMany({
      where: { clinicId, patientId, status: { in: [...ACTIVE] }, startsAt: { gt: now } },
      include: { service: { select: { name: true } }, professional: { select: { name: true } } },
      orderBy: { startsAt: 'asc' },
      take: 10,
    });
  }

  /** El paciente acepta un hueco ofrecido desde la lista de espera. El primero que llega se lo queda (no_overlap). */
  async takeWaitlistOffer(
    clinicId: string,
    input: { entryId: string; patientId: string; professionalId: string; startsAt: Date },
    now = new Date(),
  ): Promise<Appointment> {
    const entry = await this.prisma.waitlistEntry.findFirst({
      where: { id: input.entryId, clinicId, patientId: input.patientId, status: { in: ['WAITING', 'OFFERED'] } },
    });
    if (!entry) throw new SchedulingError('NOT_FOUND', 'Ya no estás en la lista de espera');
    const appt = await this.book(
      clinicId,
      { patientId: input.patientId, serviceId: entry.serviceId, professionalId: input.professionalId, startsAt: input.startsAt, source: 'WAITLIST' },
      now,
    );
    await this.prisma.waitlistEntry.update({ where: { id: entry.id }, data: { status: 'BOOKED' } });
    return appt;
  }

  /** Anota al paciente en la lista de espera de un servicio. Si ya espera ese servicio, actualiza la preferencia. */
  async joinWaitlist(
    clinicId: string,
    input: { patientId: string; serviceId: string; preferredFrom?: Date; preferredTo?: Date },
  ) {
    const { service } = await this.context(clinicId, input.serviceId);
    const patient = await this.prisma.patient.findFirst({ where: { id: input.patientId, clinicId } });
    if (!patient) throw new SchedulingError('NOT_FOUND', 'Paciente no encontrado');
    if (input.preferredFrom && input.preferredTo && input.preferredTo < input.preferredFrom)
      throw new SchedulingError('INVALID', 'Rango de fechas inválido');
    const data = { preferredFrom: input.preferredFrom ?? null, preferredTo: input.preferredTo ?? null };
    const existing = await this.prisma.waitlistEntry.findFirst({
      where: { clinicId, patientId: patient.id, serviceId: service.id, status: { in: ['WAITING', 'OFFERED'] } },
    });
    if (existing) return this.prisma.waitlistEntry.update({ where: { id: existing.id }, data: { ...data, status: 'WAITING' } });
    return this.prisma.waitlistEntry.create({ data: { ...data, clinicId, patientId: patient.id, serviceId: service.id } });
  }

  /**
   * Quién puede quedarse un hueco libre: en espera (u ofrecidos antes) de ese servicio, cuya preferencia cubre
   * el horario, sin opt-out y sin contar a `excludePatientId` (quien lo liberó). Por orden de llegada.
   */
  waitlistCandidates(clinicId: string, input: { serviceId: string; startsAt: Date; excludePatientId?: string; limit: number }) {
    return this.prisma.waitlistEntry.findMany({
      where: {
        clinicId,
        serviceId: input.serviceId,
        status: { in: ['WAITING', 'OFFERED'] },
        patient: { optOutAt: null, id: input.excludePatientId ? { not: input.excludePatientId } : undefined },
        AND: [
          { OR: [{ preferredFrom: null }, { preferredFrom: { lte: input.startsAt } }] },
          { OR: [{ preferredTo: null }, { preferredTo: { gte: input.startsAt } }] },
        ],
      },
      include: { patient: true },
      orderBy: { createdAt: 'asc' },
      take: input.limit,
    });
  }

  async markWaitlistOffered(clinicId: string, entryIds: string[]) {
    await this.prisma.waitlistEntry.updateMany({ where: { clinicId, id: { in: entryIds } }, data: { status: 'OFFERED' } });
  }

  /**
   * Inasistencias: citas activas que ya terminaron (desde el inicio del día local hace `lookbackDays`) pasan a
   * NO_SHOW. La clínica corrige desde el panel las que sí se atendieron. También vence la lista de espera pasada.
   */
  async markNoShows(clinicId: string, now = new Date(), lookbackDays = 7): Promise<number> {
    const tz = await this.timezone(clinicId);
    const since = fromZonedTime(`${formatInTimeZone(new Date(+now - lookbackDays * DAY), tz, 'yyyy-MM-dd')}T00:00:00`, tz);
    const [marked] = await this.prisma.$transaction([
      this.prisma.appointment.updateMany({
        where: { clinicId, status: { in: [...ACTIVE] }, startsAt: { gte: since }, endsAt: { lte: now } },
        data: { status: 'NO_SHOW' },
      }),
      this.prisma.waitlistEntry.updateMany({
        where: { clinicId, status: { in: ['WAITING', 'OFFERED'] }, preferredTo: { lt: now } },
        data: { status: 'EXPIRED' },
      }),
    ]);
    return marked.count;
  }

  private async emit(change: AppointmentChange) {
    for (const listener of this.listeners) {
      try {
        await listener(change);
      } catch (e) {
        this.log.error(`Fallo al reaccionar a ${change.type} de la cita ${change.appointment.id}: ${e instanceof Error ? e.message : String(e)}`, e);
      }
    }
  }

  // --- internos ---

  private async timezone(clinicId: string) {
    const clinic = await this.prisma.clinic.findUnique({ where: { id: clinicId }, select: { timezone: true } });
    if (!clinic) throw new SchedulingError('NOT_FOUND', 'Clínica no encontrada');
    return clinic.timezone;
  }

  private async context(clinicId: string, serviceId: string) {
    const tz = await this.timezone(clinicId);
    const service = await this.prisma.service.findFirst({ where: { id: serviceId, clinicId, active: true } });
    if (!service) throw new SchedulingError('NOT_FOUND', 'Servicio no encontrado');
    return { tz, service };
  }

  private async professional(clinicId: string, professionalId: string, serviceId: string) {
    const p = await this.prisma.professional.findFirst({
      where: { id: professionalId, clinicId, active: true, services: { some: { serviceId } } },
    });
    if (!p) throw new SchedulingError('NOT_FOUND', 'Profesional no disponible para este servicio');
    return p;
  }

  /** Citas activas y bloqueos que se cruzan con el rango; devuelve los ocupados de cada profesional. */
  private async busy(clinicId: string, professionalIds: string[], range: Interval) {
    const overlaps = { startsAt: { lt: range.end }, endsAt: { gt: range.start } };
    const [appointments, timeOff] = await Promise.all([
      this.prisma.appointment.findMany({
        where: { clinicId, professionalId: { in: professionalIds }, status: { in: [...ACTIVE] }, ...overlaps },
        select: { professionalId: true, startsAt: true, endsAt: true },
      }),
      this.prisma.timeOff.findMany({
        where: { clinicId, OR: [{ professionalId: null }, { professionalId: { in: professionalIds } }], ...overlaps },
        select: { professionalId: true, startsAt: true, endsAt: true },
      }),
    ]);
    return (professionalId: string) =>
      [...appointments, ...timeOff]
        .filter((b) => b.professionalId === professionalId || b.professionalId === null)
        .map((b) => ({ start: b.startsAt, end: b.endsAt }));
  }

  /** Dentro del horario laboral y fuera de bloqueos. El solapamiento con otras citas lo decide la base de datos. */
  private async assertBookable(
    clinicId: string,
    tz: string,
    professional: Professional,
    serviceId: string,
    startsAt: Date,
    endsAt: Date,
    now: Date,
  ) {
    if (Number.isNaN(+startsAt) || startsAt <= now) throw new SchedulingError('INVALID', 'La fecha debe ser futura');
    const day = formatInTimeZone(startsAt, tz, 'yyyy-MM-dd');
    const working = workingIntervals(hoursOf(professional), day, day, tz);
    const timeOff = await this.prisma.timeOff.findMany({
      where: { clinicId, OR: [{ professionalId: null }, { professionalId: professional.id }], startsAt: { lt: endsAt }, endsAt: { gt: startsAt } },
      select: { startsAt: true, endsAt: true },
    });
    const blocked = timeOff.map((b) => ({ start: b.startsAt, end: b.endsAt }));
    if (!fits(subtract(working, blocked), startsAt, endsAt))
      throw new SchedulingError('OUTSIDE_HOURS', 'Ese horario no está disponible', await this.alternatives(clinicId, tz, professional.id, serviceId, startsAt));
  }

  /**
   * Escribe citas de un profesional de una en una. La restricción no_overlap ya impide la doble reserva,
   * pero inserciones concurrentes sobre una restricción EXCLUDE pueden caer en deadlock (40P01) en vez de
   * devolver un conflicto limpio (23P01). El lock por profesional lo evita sin bloquear a los demás.
   */
  private locked<T>(professionalId: string, write: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${professionalId}))`;
      return write(tx);
    });
  }

  /** Conflicto de no_overlap → SLOT_TAKEN con alternativas; cita desaparecida → NOT_FOUND; el resto pasa tal cual. */
  private async translate(e: unknown, clinicId: string, tz: string, professionalId: string, serviceId: string, near: Date) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') return new SchedulingError('NOT_FOUND', 'Cita no encontrada');
    if (pgCode(e) !== '23P01') return e;
    return new SchedulingError('SLOT_TAKEN', 'Ese horario se acaba de ocupar', await this.alternatives(clinicId, tz, professionalId, serviceId, near));
  }

  /** Los horarios libres del mismo profesional más cercanos al pedido, desde ese día hasta 2 días después. */
  private alternatives(clinicId: string, tz: string, professionalId: string, serviceId: string, near: Date) {
    const day = formatInTimeZone(near, tz, 'yyyy-MM-dd');
    const until = formatInTimeZone(new Date(+near + 2 * DAY), tz, 'yyyy-MM-dd');
    return this.findAvailableSlots(clinicId, { serviceId, professionalId, dateFrom: day, dateTo: until, near });
  }
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const plusMinutes = (d: Date, m: number) => new Date(+d + m * 60_000);
// weeklyHours se valida al guardarse desde el panel (fase 5); aquí se confía en la forma.
const hoursOf = (p: Professional) => (p.weeklyHours ?? []) as unknown as WeeklyHours;

/** Código SQLSTATE de Postgres dentro de un error de Prisma con driver adapter. */
function pgCode(e: unknown): string | undefined {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  const meta = e.meta as { driverAdapterError?: { cause?: { code?: string } } } | undefined;
  return meta?.driverAdapterError?.cause?.code;
}
