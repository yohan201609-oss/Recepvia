// Agente de IA con alcance acotado: Claude + tools. No escribe en la base salvo por las tools (que validan)
// y el registro de uso. No conoce WhatsApp: devuelve texto y efectos, y el canal decide cómo mostrarlos.
import type Anthropic from '@anthropic-ai/sdk';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Clinic, Conversation, Patient } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma.service.js';
import { ClinicService } from '../clinic/clinic.service.js';
import { ProposalsService, type ProposalDetails } from '../proposals/proposals.service.js';
import { SchedulingService } from '../scheduling/scheduling.service.js';
import { CLAUDE_CLIENT, type ClaudeClient, type ClaudeResponse } from './claude.client.js';
import { buildSystemPrompt } from './prompt.js';
import { isUrgent, urgentReply } from './scope.js';
import { AgentTools, toolDefinitions, type TurnEffects } from './tools.js';

export const HISTORY_LIMIT = 10; // últimos mensajes de la conversación que ve el modelo
const MAX_CHARS_PER_MESSAGE = 1_000;
const MAX_TOOL_ROUNDS = 6;
const MAX_TOKENS = 1_024;

export type AgentContext = { clinic: Clinic; patient: Patient; conversation: Conversation };
export type AgentReply = { text: string | null; proposal: ProposalDetails | null; handedOff: boolean };

@Injectable()
export class AgentService {
  private readonly log = new Logger(AgentService.name);
  private readonly tools: AgentTools;

  constructor(
    private readonly prisma: PrismaService,
    clinic: ClinicService,
    private readonly scheduling: SchedulingService,
    proposals: ProposalsService,
    @Inject(CLAUDE_CLIENT) private readonly claude: ClaudeClient,
  ) {
    this.tools = new AgentTools(prisma, clinic, scheduling, proposals);
  }

  /** Responde al último mensaje de texto libre. El mensaje entrante ya está guardado en el historial. */
  async respond(ctx: AgentContext, text: string, now = new Date()): Promise<AgentReply> {
    const { clinic, patient, conversation } = ctx;
    const effects: TurnEffects = { proposal: null, handedOff: false };

    // Urgencias: respuesta fija y traspaso, sin IA. No se guarda nada del síntoma fuera del propio mensaje.
    if (isUrgent(text)) {
      await this.tools.run('handoff_to_human', { reason: 'urgent' }, this.toolContext(ctx, now), effects);
      return { text: urgentReply(clinic.name, phoneOf(clinic.faq)), proposal: null, handedOff: true };
    }

    const model = process.env.ANTHROPIC_MODEL;
    if (!model) throw new Error('Falta ANTHROPIC_MODEL');

    const upcoming = await this.scheduling.listUpcoming(clinic.id, patient.id, now);
    const system = buildSystemPrompt({
      clinicName: clinic.name,
      timezone: clinic.timezone,
      now,
      patientName: patient.name,
      upcoming: upcoming.map((a) => ({ appointmentId: a.id, service: a.service.name, professional: a.professional.name, startsAt: a.startsAt })),
    });
    const messages = await this.history(clinic.id, conversation.id);
    if (!messages.length) return { text: null, proposal: null, handedOff: false };

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const res = await this.claude.createMessage({ model, max_tokens: MAX_TOKENS, system, tools: toolDefinitions, messages });
      await this.logUsage(clinic.id, conversation.id, model, res);

      const toolUses = res.content.filter((b) => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !toolUses.length) {
        const reply = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim();
        return { text: reply || null, ...effects };
      }

      messages.push({
        role: 'assistant',
        content: res.content.map((b): Anthropic.Messages.ContentBlockParam =>
          b.type === 'text' ? { type: 'text', text: b.text } : { type: 'tool_use', id: b.id, name: b.name, input: b.input },
        ),
      });
      const results: Anthropic.Messages.ToolResultBlockParam[] = [];
      for (const use of toolUses) {
        const { result, isError } = await this.tools.run(use.name, use.input, this.toolContext(ctx, now), effects);
        results.push({ type: 'tool_result', tool_use_id: use.id, content: JSON.stringify(result), is_error: isError });
      }
      messages.push({ role: 'user', content: results });
    }

    this.log.warn(`Agente sin respuesta final tras ${MAX_TOOL_ROUNDS} rondas (conversación ${conversation.id})`);
    return { text: null, ...effects };
  }

  private toolContext(ctx: AgentContext, now: Date) {
    return { clinicId: ctx.clinic.id, conversationId: ctx.conversation.id, patientId: ctx.patient.id, timezone: ctx.clinic.timezone, now };
  }

  /** Últimos mensajes como turnos user/assistant alternados, empezando por el paciente. */
  private async history(clinicId: string, conversationId: string): Promise<Anthropic.Messages.MessageParam[]> {
    const rows = await this.prisma.message.findMany({
      where: { conversationId, conversation: { clinicId } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: HISTORY_LIMIT,
      select: { direction: true, type: true, body: true },
    });
    const turns: { role: 'user' | 'assistant'; content: string }[] = [];
    for (const m of rows.reverse()) {
      const role = m.direction === 'IN' ? 'user' : 'assistant';
      const body = (m.type === 'button' && role === 'user' ? `[Botón] ${m.body}` : m.body).slice(0, MAX_CHARS_PER_MESSAGE);
      if (!body.trim()) continue;
      const last = turns.at(-1);
      if (last?.role === role) last.content += `\n${body}`;
      else turns.push({ role, content: body });
    }
    while (turns[0]?.role === 'assistant') turns.shift();
    // Claude exige que el último turno sea del paciente; tras su primer mensaje lo último guardado es el aviso de privacidad.
    while (turns.at(-1)?.role === 'assistant') turns.pop();
    return turns;
  }

  private async logUsage(clinicId: string, conversationId: string, model: string, res: ClaudeResponse) {
    await this.prisma.usageLog.create({
      data: { clinicId, conversationId, model, inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
    });
  }
}

/** Teléfono publicado en la FAQ (clave "telefono"), si existe. */
function phoneOf(faq: unknown): string | undefined {
  if (!faq || typeof faq !== 'object' || Array.isArray(faq)) return undefined;
  const v = (faq as Record<string, unknown>).telefono;
  return typeof v === 'string' ? v : undefined;
}
