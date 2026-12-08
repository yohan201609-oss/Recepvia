import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

@Module({
  imports: [AuthModule, SchedulingModule, ConversationsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
