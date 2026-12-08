import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { INBOUND_QUEUE } from '../../common/queues.js';
import { AgentModule } from '../agent/agent.module.js';
import { WhatsAppModule } from '../channels/whatsapp/whatsapp.module.js';
import { ProposalsModule } from '../proposals/proposals.service.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { InboundProcessor } from './conversations.processor.js';
import { ConversationsService } from './conversations.service.js';
import { MessengerService } from './messenger.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: INBOUND_QUEUE }), WhatsAppModule, SchedulingModule, ProposalsModule, AgentModule],
  providers: [ConversationsService, MessengerService, InboundProcessor],
  exports: [MessengerService],
})
export class ConversationsModule {}
