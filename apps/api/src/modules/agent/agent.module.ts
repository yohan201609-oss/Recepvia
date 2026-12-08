import { Module } from '@nestjs/common';
import { ClinicModule } from '../clinic/clinic.service.js';
import { ProposalsModule } from '../proposals/proposals.service.js';
import { SchedulingModule } from '../scheduling/scheduling.module.js';
import { AgentService } from './agent.service.js';
import { AnthropicClaudeClient, CLAUDE_CLIENT } from './claude.client.js';

@Module({
  imports: [ClinicModule, SchedulingModule, ProposalsModule],
  providers: [AgentService, { provide: CLAUDE_CLIENT, useClass: AnthropicClaudeClient }],
  exports: [AgentService],
})
export class AgentModule {}
