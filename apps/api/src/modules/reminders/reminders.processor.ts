import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { REMINDERS_QUEUE } from '../../common/queues.js';
import { JOB, type ReminderJob, type WaitlistOfferJob } from './jobs.js';
import { ProactiveService } from './proactive.service.js';

@Processor(REMINDERS_QUEUE, { concurrency: 5 })
export class RemindersProcessor extends WorkerHost {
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
}
