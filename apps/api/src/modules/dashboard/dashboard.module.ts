import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { INBOUND_QUEUE } from '../../common/queues.js';
import { AuthModule } from '../auth/auth.module.js';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { PatientsService } from '../patients/patients.service.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: INBOUND_QUEUE }), AuthModule, SchedulingModule, ConversationsModule],
  controllers: [DashboardController],
  providers: [DashboardService, PatientsService],
})
export class DashboardModule {}
