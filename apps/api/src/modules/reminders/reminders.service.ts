// Programa y quita jobs de recordatorio cuando cambia la agenda, y encola la oferta de huecos liberados.
// Escucha a scheduling (onChange): el dominio no sabe que existen colas.
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { REMINDERS_QUEUE } from '../../common/queues.js';
import type { Appointment } from '../../generated/prisma/client.js';
import { SchedulingService, type AppointmentChange } from '../scheduling/scheduling.service.js';
import { freedSlotJobId, JOB, NO_SHOW_SCHEDULER, planReminders, REMINDER_KINDS, reminderJobId, type ReminderJob, type WaitlistOfferJob } from './jobs.js';

@Injectable()
export class RemindersService implements OnModuleInit {
  private readonly log = new Logger(RemindersService.name);

  constructor(
    @InjectQueue(REMINDERS_QUEUE) private readonly queue: Queue,
    private readonly scheduling: SchedulingService,
  ) {}

  async onModuleInit() {
    this.register();
    // Inasistencias cada día a las 9:00 p. m. (NO_SHOW_HOUR) en la zona de la app; cada clínica usa su propio día local.
    const hour = Number(process.env.NO_SHOW_HOUR ?? 21);
    await this.queue.upsertJobScheduler(
      NO_SHOW_SCHEDULER,
      { pattern: `0 ${hour} * * *`, tz: process.env.APP_TIMEZONE ?? 'America/Santo_Domingo' },
      { name: JOB.noShow, data: {} },
    );
  }

  register() {
    this.scheduling.onChange((c) => this.onChange(c));
  }

  async onChange(c: AppointmentChange): Promise<void> {
    const appt = c.appointment;
    switch (c.type) {
      case 'BOOKED':
        return this.schedule(appt, c.now);
      case 'RESCHEDULED':
        await this.schedule(appt, c.now);
        if (c.previous) await this.offerFreedSlot(appt, c.previous.startsAt, c.now);
        return;
      case 'CANCELLED':
        await this.unschedule(appt.id);
        return this.offerFreedSlot(appt, appt.startsAt, c.now);
    }
  }

  /** Reemplaza los recordatorios de la cita según su horario actual. Idempotente. */
  async schedule(appt: Appointment, now: Date): Promise<void> {
    await this.unschedule(appt.id);
    for (const r of planReminders(appt.startsAt, now)) {
      const data: ReminderJob = { clinicId: appt.clinicId, appointmentId: appt.id, kind: r.kind, startsAt: appt.startsAt.toISOString() };
      await this.queue.add(JOB.reminder, data, { jobId: reminderJobId(appt.id, r.kind), delay: r.delay });
    }
  }

  async unschedule(appointmentId: string): Promise<void> {
    for (const kind of REMINDER_KINDS) {
      // 0 = no existía o se está ejecutando; el job revalida la cita antes de enviar, así que no hace falta más.
      const removed = await this.queue.remove(reminderJobId(appointmentId, kind));
      if (removed === 0) this.log.debug(`Recordatorio ${kind} de ${appointmentId} no estaba en cola`);
    }
  }

  private async offerFreedSlot(appt: Appointment, startsAt: Date, now: Date): Promise<void> {
    if (startsAt <= now) return;
    const jobId = freedSlotJobId(appt.professionalId, startsAt);
    await this.queue.remove(jobId); // si el mismo hueco se libera otra vez, se vuelve a ofrecer
    const data: WaitlistOfferJob = {
      clinicId: appt.clinicId,
      serviceId: appt.serviceId,
      professionalId: appt.professionalId,
      startsAt: startsAt.toISOString(),
      freedByPatientId: appt.patientId,
    };
    await this.queue.add(JOB.waitlistOffer, data, { jobId });
  }
}
