// Mensajes proactivos (plantillas): recordatorios y ofertas de lista de espera. También corre las inasistencias.
// Revalida todo al ejecutar: la cita pudo moverse o cancelarse y el paciente pudo escribir BAJA.
import { Injectable, Logger } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import { es } from 'date-fns/locale';
import type { Clinic, Patient } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma.service.js';
import { encodeAction } from '../conversations/actions.js';
import { MessengerService, type ConversationContext } from '../conversations/messenger.service.js';
import { SchedulingError, SchedulingService } from '../scheduling/scheduling.service.js';
import type { ReminderJob, WaitlistOfferJob } from './jobs.js';

export const WAITLIST_OFFER_BATCH = 3; // a cuántos se ofrece el hueco a la vez; el primero que pulsa se lo queda
const TEMPLATE_LANGUAGE = 'es';

export type ReminderOutcome = 'SENT' | 'SKIPPED_INACTIVE' | 'SKIPPED_MOVED' | 'SKIPPED_PAST' | 'SKIPPED_OPT_OUT';

@Injectable()
export class ProactiveService {
  private readonly log = new Logger(ProactiveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduling: SchedulingService,
    private readonly messenger: MessengerService,
  ) {}

  /** recordatorio_24h (Confirmo / Necesito cambiar) o recordatorio_2h (solo Confirmo). */
  async sendReminder(job: ReminderJob, now = new Date()): Promise<ReminderOutcome> {
    const appt = await this.prisma.appointment.findFirst({
      where: { id: job.appointmentId, clinicId: job.clinicId },
      include: { clinic: true, patient: true, service: { select: { name: true } } },
    });
    if (!appt || (appt.status !== 'BOOKED' && appt.status !== 'CONFIRMED')) return 'SKIPPED_INACTIVE';
    if (appt.startsAt.toISOString() !== job.startsAt) return 'SKIPPED_MOVED'; // job viejo de antes de reprogramar
    if (appt.startsAt <= now) return 'SKIPPED_PAST';
    if (appt.patient.optOutAt) return 'SKIPPED_OPT_OUT';

    const ctx = await this.context(appt.clinic, appt.patient);
    const confirm = encodeAction({ action: 'CONFIRM', appointmentId: appt.id });
    const change = encodeAction({ action: 'CHANGE', appointmentId: appt.id });
    await this.messenger.send(
      ctx,
      {
        type: 'template',
        name: job.kind === '24h' ? 'recordatorio_24h' : 'recordatorio_2h',
        language: TEMPLATE_LANGUAGE,
        params: templateParams(appt.clinic, appt.patient, appt.service.name, appt.startsAt),
        buttonPayloads: job.kind === '24h' ? [confirm, change] : [confirm],
        category: 'UTILITY',
      },
      now,
    );
    return 'SENT';
  }

  /** Ofrece un hueco liberado a los primeros de la lista de espera (plantilla hueco_disponible, botón "Lo quiero"). */
  async offerFreedSlot(job: WaitlistOfferJob, now = new Date()): Promise<number> {
    const startsAt = new Date(job.startsAt);
    if (startsAt <= now) return 0;
    try {
      // ¿Sigue libre? Si alguien lo tomó o se bloqueó, no se ofrece.
      await this.scheduling.checkAvailable(job.clinicId, { serviceId: job.serviceId, professionalId: job.professionalId, startsAt }, now);
    } catch (e) {
      if (e instanceof SchedulingError) return 0;
      throw e;
    }
    const clinic = await this.prisma.clinic.findUniqueOrThrow({ where: { id: job.clinicId } });
    const service = await this.prisma.service.findFirstOrThrow({ where: { id: job.serviceId, clinicId: job.clinicId }, select: { name: true } });
    const candidates = await this.scheduling.waitlistCandidates(job.clinicId, {
      serviceId: job.serviceId,
      startsAt,
      excludePatientId: job.freedByPatientId,
      limit: WAITLIST_OFFER_BATCH,
    });

    const offered: string[] = [];
    for (const entry of candidates) {
      try {
        const ctx = await this.context(clinic, entry.patient);
        await this.messenger.send(
          ctx,
          {
            type: 'template',
            name: 'hueco_disponible',
            language: TEMPLATE_LANGUAGE,
            params: templateParams(clinic, entry.patient, service.name, startsAt),
            buttonPayloads: [encodeAction({ action: 'WAITLIST', entryId: entry.id, professionalId: job.professionalId, startsAt })],
            category: 'UTILITY',
          },
          now,
        );
        offered.push(entry.id);
      } catch (e) {
        this.log.error(`No se pudo ofrecer el hueco a la entrada ${entry.id}: ${e instanceof Error ? e.message : String(e)}`, e);
      }
    }
    if (offered.length) await this.scheduling.markWaitlistOffered(job.clinicId, offered);
    return offered.length;
  }

  /** Inasistencias de todas las clínicas (o de las indicadas), cada una con su día local. */
  async markNoShows(now = new Date(), clinicIds?: string[]): Promise<number> {
    const clinics = await this.prisma.clinic.findMany({ where: clinicIds ? { id: { in: clinicIds } } : undefined, select: { id: true } });
    let total = 0;
    for (const c of clinics) total += await this.scheduling.markNoShows(c.id, now);
    return total;
  }

  /** La conversación puede no existir (cita creada por recepción): se crea sin abrir la ventana de 24 h. */
  private async context(clinic: Clinic, patient: Patient): Promise<ConversationContext> {
    const conversation = await this.prisma.conversation.upsert({
      where: { clinicId_patientId: { clinicId: clinic.id, patientId: patient.id } },
      create: { clinicId: clinic.id, patientId: patient.id },
      update: {},
    });
    return { clinic, patient, conversation };
  }
}

/** {{1}} nombre, {{2}} servicio, {{3}} día, {{4}} hora, {{5}} clínica, todo en la zona de la clínica. */
export function templateParams(clinic: Clinic, patient: Patient, serviceName: string, startsAt: Date): string[] {
  const tz = clinic.timezone;
  return [
    patient.name?.trim().split(/\s+/)[0] || 'paciente',
    serviceName,
    formatInTimeZone(startsAt, tz, "EEEE d 'de' MMMM", { locale: es }),
    formatInTimeZone(startsAt, tz, 'h:mm aaa', { locale: es }),
    clinic.name,
  ];
}
