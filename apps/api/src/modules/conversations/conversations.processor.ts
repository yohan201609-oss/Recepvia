import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { INBOUND_QUEUE } from '../../common/queues.js';
import type { InboundMessage } from '../channels/whatsapp/webhook.js';
import { ConversationsService } from './conversations.service.js';

// Concurrencia 1: los mensajes se procesan en orden. ponytail: un solo worker global; particionar por clínica si hay cola.
@Processor(INBOUND_QUEUE, { concurrency: 1 })
export class InboundProcessor extends WorkerHost {
  constructor(private readonly conversations: ConversationsService) {
    super();
  }

  process(job: Job<InboundMessage>) {
    return this.conversations.handleInbound(job.data);
  }
}
