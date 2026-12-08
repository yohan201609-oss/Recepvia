import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { REMINDERS_QUEUE } from '../../common/queues.js';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { ProactiveService } from './proactive.service.js';
import { RemindersProcessor } from './reminders.processor.js';
import { RemindersService } from './reminders.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: REMINDERS_QUEUE }), SchedulingModule, ConversationsModule],
  providers: [RemindersService, ProactiveService, RemindersProcessor],
})
export class RemindersModule {}
