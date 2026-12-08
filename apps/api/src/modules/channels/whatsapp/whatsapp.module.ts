import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { INBOUND_QUEUE } from '../../../common/queues.js';
import { WhatsAppClient } from './whatsapp.client.js';
import { WhatsAppWebhookController } from './whatsapp.controller.js';

@Module({
  imports: [BullModule.registerQueue({ name: INBOUND_QUEUE })],
  controllers: [WhatsAppWebhookController],
  providers: [WhatsAppClient],
  exports: [WhatsAppClient],
})
export class WhatsAppModule {}
