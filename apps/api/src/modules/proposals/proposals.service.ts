// Propuestas de agenda pendientes de confirmación. El agente (o cualquier canal) propone; solo una
// confirmación explícita del paciente (botón) ejecuta la reserva, el cambio o la cancelación en scheduling.
// No conoce WhatsApp ni el agente. Toda consulta filtra por clinicId y por el paciente dueño.
import { Injectable, Module } from '@nestjs/common';
import type { Appointment, Proposal, ProposalKind } from '../../generated/prisma/client.js';
import { localDate } from '../../common/time.js';
import { PrismaService } from '../../prisma.service.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { SchedulingError, SchedulingService, type Slot } from '../scheduling/scheduling.service.js';

export const PROPOSAL_TTL_MINUTES = 30;
const DAY = 86_400_000;

/** Lo necesario para mostrarle la propuesta al paciente, sea cual sea el canal. */
export type ProposalDetails = {
  id: string;
  kind: ProposalKind;
  serviceName: string;
  professionalName: string;
  startsAt: Date; // BOOK/RESCHEDULE: horario propuesto; CANCEL: horario de la cita a cancelar
  previousStartsAt: Date | null; // RESCHEDULE: horario actual de la cita
  expiresAt: Date;
};

export type ConfirmResult =
  | { outcome: 'DONE'; kind: ProposalKind; appointment: Appointment }
  | { outcome: 'ALREADY_DONE'; kind: ProposalKind; appointment: Appointment | null }
  | { outcome: 'IN_PROGRESS' }
  | { outcome: 'EXPIRED'; kind: ProposalKind; alternatives: ProposalDetails[] }
  | { outcome: 'SLOT_TAKEN'; kind: ProposalKind; alternatives: ProposalDetails[] }
  | { outcome: 'NOT_ACTIVE' };

type Owner = { conversationId: string; patientId: string };

@Injectable()
export class ProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduling: SchedulingService,
  ) {}

  /** Valida el horario contra la agenda real (lanza SchedulingError con alternativas) y deja la propuesta pendiente. */
  async proposeBooking(
    clinicId: string,
    input: Owner & { serviceId: string; professionalId: string; startsAt: Date; patientName?: string },
    now = new Date(),
  ): Promise<ProposalDetails> {
    await this.assertPatient(clinicId, input);
    await this.scheduling.checkAvailable(clinicId, { serviceId: input.serviceId, professionalId: input.professionalId, startsAt: input.startsAt }, now);
    return this.create(clinicId, input, now, [
      { kind: 'BOOK', serviceId: input.serviceId, professionalId: input.professionalId, startsAt: input.startsAt, patientName: input.patientName },
    ]).then(([d]) => d);
  }

  async proposeReschedule(
    clinicId: string,
    input: Owner & { appointmentId: string; newStartsAt: Date },
    now = new Date(),
  ): Promise<ProposalDetails> {
    await this.assertPatient(clinicId, input);
    const appt = await this.scheduling.getActiveAppointment(clinicId, { appointmentId: input.appointmentId, patientId: input.patientId });
    await this.scheduling.checkAvailable(
      clinicId,
      { serviceId: appt.serviceId, professionalId: appt.professionalId, startsAt: input.newStartsAt, excludeAppointmentId: appt.id },
      now,
    );
    return this.create(clinicId, input, now, [{ kind: 'RESCHEDULE', appointmentId: appt.id, startsAt: input.newStartsAt }]).then(([d]) => d);
  }

  async proposeCancel(clinicId: string, input: Owner & { appointmentId: string }, now = new Date()): Promise<ProposalDetails> {
    await this.assertPatient(clinicId, input);
    const appt = await this.scheduling.getActiveAppointment(clinicId, { appointmentId: input.appointmentId, patientId: input.patientId });
    if (appt.startsAt <= now) throw new SchedulingError('INVALID', 'La cita ya pasó');
    return this.create(clinicId, input, now, [{ kind: 'CANCEL', appointmentId: appt.id }]).then(([d]) => d);
  }

  /**
   * Ejecuta la propuesta si sigue vigente. Idempotente: repetir el botón no crea otra cita.
   * Si el horario se ocupó o la propuesta venció, devuelve nuevas propuestas con horarios libres.
   */
  async confirm(clinicId: string, input: { proposalId: string; patientId: string }, now = new Date()): Promise<ConfirmResult> {
    const p = await this.prisma.proposal.findFirst({ where: { id: input.proposalId, clinicId, patientId: input.patientId } });
    if (!p) return { outcome: 'NOT_ACTIVE' };
    if (p.status === 'DONE') {
      const appointment = p.appointmentId ? await this.prisma.appointment.findFirst({ where: { id: p.appointmentId, clinicId } }) : null;
      return { outcome: 'ALREADY_DONE', kind: p.kind, appointment };
    }
    if (p.status === 'PROCESSING') return { outcome: 'IN_PROGRESS' };
    if (p.status !== 'PENDING') return { outcome: 'NOT_ACTIVE' };
    if (p.expiresAt <= now) return this.expire(clinicId, p, now);

    // Reclamo atómico: si dos pulsaciones llegan a la vez, solo una pasa de PENDING a PROCESSING.
    const claimed = await this.prisma.proposal.updateMany({ where: { id: p.id, clinicId, status: 'PENDING' }, data: { status: 'PROCESSING' } });
    if (claimed.count === 0) return { outcome: 'IN_PROGRESS' };

    try {
      const appointment = await this.execute(clinicId, p, now);
      await this.prisma.$transaction([
        this.prisma.proposal.update({ where: { id: p.id }, data: { status: 'DONE', resolvedAt: now, appointmentId: appointment.id } }),
        this.prisma.proposal.updateMany({
          where: { clinicId, conversationId: p.conversationId, status: 'PENDING' },
          data: { status: 'SUPERSEDED', resolvedAt: now },
        }),
      ]);
      return { outcome: 'DONE', kind: p.kind, appointment };
    } catch (e) {
      if (!(e instanceof SchedulingError)) {
        // Error inesperado (red, base de datos): se libera para poder reintentar.
        await this.prisma.proposal.update({ where: { id: p.id }, data: { status: 'PENDING' } });
        throw e;
      }
      if (e.code === 'INVALID') return this.expire(clinicId, p, now); // el horario ya pasó
      await this.prisma.proposal.update({ where: { id: p.id }, data: { status: 'FAILED', resolvedAt: now } });
      if (e.code === 'NOT_FOUND') return { outcome: 'NOT_ACTIVE' }; // la cita ya no existe o ya estaba cancelada
      // SLOT_TAKEN u OUTSIDE_HOURS (se bloqueó el horario): ofrecer las alternativas del mismo profesional.
      return { outcome: 'SLOT_TAKEN', kind: p.kind, alternatives: await this.offer(clinicId, p, e.alternatives, now) };
    }
  }

  /** "Cambiar" / "No": descarta la propuesta. Devuelve false si ya no estaba pendiente. */
  async reject(clinicId: string, input: { proposalId: string; patientId: string }, now = new Date()): Promise<{ rejected: boolean; kind: ProposalKind | null }> {
    const p = await this.prisma.proposal.findFirst({ where: { id: input.proposalId, clinicId, patientId: input.patientId } });
    if (!p) return { rejected: false, kind: null };
    const r = await this.prisma.proposal.updateMany({ where: { id: p.id, clinicId, status: 'PENDING' }, data: { status: 'REJECTED', resolvedAt: now } });
    return { rejected: r.count === 1, kind: p.kind };
  }

  // --- internos ---

  private async execute(clinicId: string, p: Proposal, now: Date): Promise<Appointment> {
    const patientId = p.patientId;
    switch (p.kind) {
      case 'BOOK': {
        const appt = await this.scheduling.book(
          clinicId,
          { patientId, serviceId: req(p.serviceId), professionalId: req(p.professionalId), startsAt: req(p.startsAt), source: 'WHATSAPP_AGENT' },
          now,
        );
        if (p.patientName) await this.prisma.patient.updateMany({ where: { id: patientId, clinicId }, data: { name: p.patientName } });
        return appt;
      }
      case 'RESCHEDULE':
        return this.scheduling.reschedule(clinicId, { appointmentId: req(p.appointmentId), newStartsAt: req(p.startsAt), patientId }, now);
      case 'CANCEL':
        return this.scheduling.cancel(clinicId, { appointmentId: req(p.appointmentId), patientId }, now);
    }
  }

  /** Marca vencida y, si aplica, ofrece horarios libres cercanos al propuesto (mismo profesional). */
  private async expire(clinicId: string, p: Proposal, now: Date): Promise<ConfirmResult> {
    await this.prisma.proposal.update({ where: { id: p.id }, data: { status: 'EXPIRED', resolvedAt: now } });
    if (p.kind === 'CANCEL') return { outcome: 'EXPIRED', kind: p.kind, alternatives: [] };
    try {
      const target = await this.target(clinicId, p);
      const { timezone: tz } = await this.prisma.clinic.findUniqueOrThrow({ where: { id: clinicId }, select: { timezone: true } });
      const from = new Date(Math.max(+now, +req(p.startsAt)));
      const slots = await this.scheduling.findAvailableSlots(
        clinicId,
        { serviceId: target.serviceId, professionalId: target.professionalId, dateFrom: localDate(from, tz), dateTo: localDate(new Date(+from + 2 * DAY), tz), near: from },
        now,
      );
      return { outcome: 'EXPIRED', kind: p.kind, alternatives: await this.offer(clinicId, p, slots, now) };
    } catch (e) {
      if (e instanceof SchedulingError) return { outcome: 'EXPIRED', kind: p.kind, alternatives: [] };
      throw e;
    }
  }

  /** Servicio y profesional a los que se refiere la propuesta. */
  private async target(clinicId: string, p: Proposal): Promise<{ serviceId: string; professionalId: string }> {
    if (p.kind === 'BOOK') return { serviceId: req(p.serviceId), professionalId: req(p.professionalId) };
    const appt = await this.prisma.appointment.findFirst({ where: { id: req(p.appointmentId), clinicId } });
    if (!appt) throw new SchedulingError('NOT_FOUND', 'Cita no encontrada');
    return { serviceId: appt.serviceId, professionalId: appt.professionalId };
  }

  /** Convierte horarios libres en propuestas nuevas del mismo tipo (elegir una fila = confirmar ese horario). */
  private offer(clinicId: string, p: Proposal, slots: Slot[], now: Date): Promise<ProposalDetails[]> {
    if (!slots.length || p.kind === 'CANCEL') return Promise.resolve([]);
    return this.create(
      clinicId,
      p,
      now,
      slots.map((s) =>
        p.kind === 'BOOK'
          ? { kind: 'BOOK' as const, serviceId: p.serviceId, professionalId: s.professionalId, startsAt: s.startsAt, patientName: p.patientName ?? undefined }
          : { kind: 'RESCHEDULE' as const, appointmentId: p.appointmentId, startsAt: s.startsAt },
      ),
    );
  }

  /** Reemplaza las pendientes de la conversación (solo vale la última oferta) y crea las nuevas. */
  private async create(
    clinicId: string,
    owner: Owner,
    now: Date,
    items: { kind: ProposalKind; serviceId?: string | null; professionalId?: string | null; startsAt?: Date; appointmentId?: string | null; patientName?: string }[],
  ): Promise<ProposalDetails[]> {
    const expiresAt = new Date(+now + PROPOSAL_TTL_MINUTES * 60_000);
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.proposal.updateMany({
        where: { clinicId, conversationId: owner.conversationId, status: 'PENDING' },
        data: { status: 'SUPERSEDED', resolvedAt: now },
      });
      const out: Proposal[] = [];
      for (const item of items)
        out.push(await tx.proposal.create({ data: { ...item, clinicId, conversationId: owner.conversationId, patientId: owner.patientId, expiresAt } }));
      return out;
    });
    return Promise.all(created.map((p) => this.details(clinicId, p)));
  }

  private async details(clinicId: string, p: Proposal): Promise<ProposalDetails> {
    const base = { id: p.id, kind: p.kind, expiresAt: p.expiresAt };
    if (p.kind === 'BOOK') {
      const [service, professional] = await Promise.all([
        this.prisma.service.findFirstOrThrow({ where: { id: req(p.serviceId), clinicId }, select: { name: true } }),
        this.prisma.professional.findFirstOrThrow({ where: { id: req(p.professionalId), clinicId }, select: { name: true } }),
      ]);
      return { ...base, serviceName: service.name, professionalName: professional.name, startsAt: req(p.startsAt), previousStartsAt: null };
    }
    const appt = await this.prisma.appointment.findFirstOrThrow({
      where: { id: req(p.appointmentId), clinicId },
      include: { service: { select: { name: true } }, professional: { select: { name: true } } },
    });
    return {
      ...base,
      serviceName: appt.service.name,
      professionalName: appt.professional.name,
      startsAt: p.kind === 'RESCHEDULE' ? req(p.startsAt) : appt.startsAt,
      previousStartsAt: p.kind === 'RESCHEDULE' ? appt.startsAt : null,
    };
  }

  private async assertPatient(clinicId: string, owner: Owner) {
    const ok = await this.prisma.conversation.findFirst({ where: { id: owner.conversationId, clinicId, patientId: owner.patientId }, select: { id: true } });
    if (!ok) throw new SchedulingError('NOT_FOUND', 'Conversación no encontrada');
  }
}

/** Campos que el tipo de propuesta garantiza (se escriben juntos en create). */
function req<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error('Propuesta incompleta');
  return v;
}

@Module({ imports: [SchedulingModule], providers: [ProposalsService], exports: [ProposalsService] })
export class ProposalsModule {}
