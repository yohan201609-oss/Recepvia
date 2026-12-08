// Puerto hacia Claude. El agente depende de esta interfaz mínima; en tests se sustituye por un cliente falso.
import Anthropic from '@anthropic-ai/sdk';
import { Injectable } from '@nestjs/common';

export const CLAUDE_CLIENT = Symbol('CLAUDE_CLIENT');

export type ClaudeBlock = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown };

export type ClaudeRequest = {
  model: string;
  max_tokens: number;
  system: string;
  tools: Anthropic.Messages.Tool[];
  messages: Anthropic.Messages.MessageParam[];
};

export type ClaudeResponse = {
  content: ClaudeBlock[];
  stop_reason: Anthropic.Messages.StopReason | null;
  usage: { input_tokens: number; output_tokens: number };
};

export interface ClaudeClient {
  createMessage(req: ClaudeRequest): Promise<ClaudeResponse>;
}

/** Cliente real (Anthropic SDK). Se crea al primer uso para que la app arranque aunque falte la clave. */
@Injectable()
export class AnthropicClaudeClient implements ClaudeClient {
  private client: Anthropic | undefined;

  async createMessage(req: ClaudeRequest): Promise<ClaudeResponse> {
    this.client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const res = await this.client.messages.create(req);
    return {
      // Solo usamos texto y tool use (sin thinking ni herramientas de servidor).
      content: res.content.flatMap((b): ClaudeBlock[] =>
        b.type === 'text' ? [{ type: 'text', text: b.text }] : b.type === 'tool_use' ? [{ type: 'tool_use', id: b.id, name: b.name, input: b.input }] : [],
      ),
      stop_reason: res.stop_reason,
      usage: { input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens },
    };
  }
}
