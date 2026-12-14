// Solo para tests: cliente de Claude con respuestas guionadas. Guarda cada petición para inspeccionarla.
import type { ClaudeClient, ClaudeRequest, ClaudeResponse } from '../modules/agent/claude.client.js';

export type Step = (req: ClaudeRequest) => ClaudeResponse;
const usage = { input_tokens: 120, output_tokens: 30 };
let seq = 0;

export const text = (t: string): ClaudeResponse => ({ content: [{ type: 'text', text: t }], stop_reason: 'end_turn', usage });
export const toolUse = (name: string, input: unknown): ClaudeResponse => ({
  content: [{ type: 'tool_use', id: `toolu_${++seq}`, name, input }],
  stop_reason: 'tool_use',
  usage,
});

/** Resultados de herramientas que el agente devolvió en la última petición. */
export function toolResults(req: ClaudeRequest): { result: Record<string, unknown>; isError: boolean }[] {
  const last = req.messages.at(-1);
  if (!last || typeof last.content === 'string') return [];
  return last.content.flatMap((b) =>
    b.type === 'tool_result' && typeof b.content === 'string' ? [{ result: JSON.parse(b.content) as Record<string, unknown>, isError: b.is_error === true }] : [],
  );
}

export class FakeClaude implements ClaudeClient {
  readonly calls: ClaudeRequest[] = [];
  private steps: Step[] = [];
  failWith: Error | null = null;

  /** Encola las respuestas de los próximos turnos del modelo. */
  script(...steps: (Step | ClaudeResponse)[]) {
    this.steps.push(...steps.map((s) => (typeof s === 'function' ? s : () => s)));
  }

  async createMessage(req: ClaudeRequest): Promise<ClaudeResponse> {
    this.calls.push(structuredClone(req));
    if (this.failWith) throw this.failWith;
    if (req.messages.at(-1)?.role !== 'user') throw new Error('400 The conversation must end with a user message'); // como la API real
    const next = this.steps.shift();
    return next ? next(req) : text('¿En qué te puedo ayudar?');
  }

  get pending() {
    return this.steps.length;
  }
}
