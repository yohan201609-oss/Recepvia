import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { INBOUND_QUEUE } from '../../common/queues.js';
import type { InboundMessage } from '../channels/whatsapp/webhook.js';
import { ConversationsService } from './conversations.service.js';

// Concurrencia 1: los mensajes se procesan en orden. ponytail: un solo worker global; particionar por clínica si hay cola.
@Processor(INBOUND_QUEUE, { concurrency: 1 })
export class InboundProcessor extends WorkerHost {
  private readonly log = new Logger(InboundProcessor.name);

  constructor(private readonly conversations: ConversationsService) {
    super();
  }

  process(job: Job<InboundMessage>) {
    return this.conversations.handleInbound(job.data);
  }

  // Un job que falla (attempts: 1) no se reintenta: queda en el registro y en Sentry.
  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error) {
    this.log.error(`Job ${job?.name ?? '?'} (${job?.id ?? '?'}) falló: ${err.message}`, err);
  }
}
