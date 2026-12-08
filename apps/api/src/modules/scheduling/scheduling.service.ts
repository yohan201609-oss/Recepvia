// Dominio de agenda. No conoce WhatsApp ni el agente: recibe ids ya resueltos y siempre filtra por clinicId.
import { Injectable } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import { Prisma, type Appointment, type BookingSource } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma.service.js';
import { fits, slotStarts, subtract, workingIntervals, type Interval, type WeeklyHours } from './availability.js';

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

@Injectable()
export class SchedulingService {
  constructor(private readonly prisma: PrismaService) {}

  /** Hasta 6 horarios libres para un servicio entre dos fechas locales (YYYY-MM-DD, inclusive). */
  async findAvailableSlots(
    clinicId: string,
    input: { serviceId: string; dateFrom: string; dateTo: string; professionalId?: string },
    now = new Date(),
  ): Promise<Slot[]> {
    const { dateFrom, dateTo } = input;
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
        if (!byStart.has(+start))
          byStart.set(+start, { startsAt: start, endsAt: plusMinutes(start, service.durationMinutes), professionalId: p.id, professionalName: p.name });
      }
    }
    return [...byStart.values()].sort((a, b) => +a.startsAt - +b.startsAt).slice(0, MAX_SLOTS);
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

    try {
      return await this.locked(professional.id, (tx) =>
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

    try {
      // El UPDATE exige que siga activa: si se canceló mientras tanto, P2025 → NOT_FOUND.
      return await this.locked(appt.professionalId, (tx) =>
        tx.appointment.update({
          where: { id: appt.id, clinicId, status: { in: [...ACTIVE] } },
          data: { startsAt: input.newStartsAt, endsAt, status: 'BOOKED', confirmedAt: null },
        }),
      );
    } catch (e) {
      throw await this.translate(e, clinicId, tz, appt.professionalId, appt.serviceId, input.newStartsAt);
    }
  }

  /** Cancela una cita activa. Si se pasa patientId, la cita debe ser suya. */
  async cancel(clinicId: string, input: { appointmentId: string; patientId?: string }, now = new Date()): Promise<Appointment> {
    try {
      return await this.prisma.appointment.update({
        where: { id: input.appointmentId, clinicId, patientId: input.patientId, status: { in: [...ACTIVE] } },
        data: { status: 'CANCELLED', cancelledAt: now },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025')
        throw new SchedulingError('NOT_FOUND', 'Cita no encontrada');
      throw e;
    }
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

  /** Horarios libres del mismo profesional desde el día pedido hasta 2 días después. */
  private alternatives(clinicId: string, tz: string, professionalId: string, serviceId: string, near: Date) {
    const day = formatInTimeZone(near, tz, 'yyyy-MM-dd');
    const until = formatInTimeZone(new Date(+near + 2 * DAY), tz, 'yyyy-MM-dd');
    return this.findAvailableSlots(clinicId, { serviceId, professionalId, dateFrom: day, dateTo: until });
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
