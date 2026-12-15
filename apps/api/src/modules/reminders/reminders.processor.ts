import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { REMINDERS_QUEUE } from '../../common/queues.js';
import { JOB, type ReminderJob, type WaitlistOfferJob } from './jobs.js';
import { ProactiveService } from './proactive.service.js';

@Processor(REMINDERS_QUEUE, { concurrency: 5 })
export class RemindersProcessor extends WorkerHost {
  private readonly log = new Logger(RemindersProcessor.name);

  constructor(private readonly proactive: ProactiveService) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case JOB.reminder:
        return this.proactive.sendReminder(job.data as ReminderJob);
      case JOB.waitlistOffer:
        return this.proactive.offerFreedSlot(job.data as WaitlistOfferJob);
      case JOB.noShow:
        return this.proactive.markNoShows();
      default:
        throw new Error(`Job desconocido en ${REMINDERS_QUEUE}: ${job.name}`);
    }
  }

  // Un job que falla (attempts: 1) no se reintenta: queda en el registro y en Sentry.
  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error) {
    this.log.error(`Job ${job?.name ?? '?'} (${job?.id ?? '?'}) falló: ${err.message}`, err);
  }
}
