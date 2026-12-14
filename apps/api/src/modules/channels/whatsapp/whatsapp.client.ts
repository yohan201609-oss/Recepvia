// Cliente de envío de WhatsApp Cloud API (Graph). Solo HTTP: no sabe de clínicas, pacientes ni base de datos.
import { Injectable } from '@nestjs/common';

export type OutboundContent =
  | { type: 'text'; text: string }
  | { type: 'buttons'; text: string; buttons: { id: string; title: string }[] } // máx. 3
  | { type: 'list'; text: string; button: string; rows: { id: string; title: string; description?: string }[] } // máx. 10
  | { type: 'template'; name: string; language: string; params: string[]; buttonPayloads?: string[]; category: 'UTILITY' | 'MARKETING' };

export type WhatsAppCredentials = { phoneNumberId: string; accessToken: string };

@Injectable()
export class WhatsAppClient {
  /** Envía y devuelve el waMessageId. */
  async send(creds: WhatsAppCredentials, to: string, content: OutboundContent): Promise<string> {
    const version = process.env.WA_GRAPH_API_VERSION;
    const simulator = process.env.WA_GRAPH_URL; // solo desarrollo: scripts/chat.ts hace de Meta
    if (!simulator && !version) throw new Error('Falta WA_GRAPH_API_VERSION');
    const res = await fetch(`${simulator || `https://graph.facebook.com/${version}`}/${creds.phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${creds.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/^\+/, ''), ...toPayload(content) }),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { code?: number; message?: string } };
    const id = json.messages?.[0]?.id;
    if (!res.ok || !id) throw new Error(`WhatsApp respondió ${res.status}: ${json.error?.code ?? ''} ${json.error?.message ?? ''}`.trim());
    return id;
  }
}

/** Cuerpo de Graph para cada tipo. Recorta a los límites de Meta para no recibir un 400 por un título largo. */
export function toPayload(content: OutboundContent) {
  switch (content.type) {
    case 'text':
      return { type: 'text', text: { body: content.text } };
    case 'buttons':
      return {
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: content.text },
          action: { buttons: content.buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title.slice(0, 20) } })) },
        },
      };
    case 'list':
      return {
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: content.text },
          action: {
            button: content.button.slice(0, 20),
            sections: [
              {
                title: content.button.slice(0, 24),
                rows: content.rows.slice(0, 10).map((r) => ({ id: r.id, title: r.title.slice(0, 24), description: r.description?.slice(0, 72) })),
              },
            ],
          },
        },
      };
    case 'template':
      return {
        type: 'template',
        template: {
          name: content.name,
          language: { code: content.language },
          components: [
            { type: 'body', parameters: content.params.map((text) => ({ type: 'text', text })) },
            ...(content.buttonPayloads ?? []).map((payload, index) => ({
              type: 'button',
              sub_type: 'quick_reply',
              index: String(index),
              parameters: [{ type: 'payload', payload }],
            })),
          ],
        },
      };
  }
}
