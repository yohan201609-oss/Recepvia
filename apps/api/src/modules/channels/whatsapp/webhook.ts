// Webhook de WhatsApp Cloud API: verificación de firma y normalización. Funciones puras.
import { createHmac, timingSafeEqual } from 'node:crypto';

/** Mensaje entrante ya normalizado; es lo único que sale del adaptador hacia el resto del sistema. */
export type InboundMessage = {
  phoneNumberId: string; // a qué número de clínica escribieron
  waMessageId: string;
  from: string; // E.164 con "+"
  profileName?: string;
  timestamp: string; // ISO
  kind: 'text' | 'button' | 'unsupported';
  text?: string; // cuerpo del texto o título del botón
  payload?: string; // id del botón o fila elegida
};

/** X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(App Secret, cuerpo crudo). */
export function isValidSignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!appSecret || !header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const given = Buffer.from(header.slice('sha256='.length), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type WaMessage = {
  id: string;
  from: string;
  timestamp: string; // segundos Unix
  type: string;
  text?: { body: string };
  button?: { payload: string; text: string }; // botón de plantilla
  interactive?: { button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } };
};
type WaWebhook = {
  entry?: {
    changes?: {
      value?: {
        metadata?: { phone_number_id: string };
        contacts?: { wa_id: string; profile?: { name?: string } }[];
        messages?: WaMessage[];
      };
    }[];
  }[];
};

/** Extrae los mensajes entrantes. Ignora estados de entrega y otros eventos. */
export function parseWebhook(body: unknown): InboundMessage[] {
  const out: InboundMessage[] = [];
  for (const entry of (body as WaWebhook)?.entry ?? []) {
    for (const { value } of entry.changes ?? []) {
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (!phoneNumberId) continue;
      for (const m of value?.messages ?? []) {
        const reply = m.interactive?.button_reply ?? m.interactive?.list_reply;
        const base = {
          phoneNumberId,
          waMessageId: m.id,
          from: `+${m.from}`,
          profileName: value?.contacts?.find((c) => c.wa_id === m.from)?.profile?.name,
          timestamp: new Date(Number(m.timestamp) * 1000).toISOString(),
        };
        if (m.type === 'text' && m.text) out.push({ ...base, kind: 'text', text: m.text.body });
        else if (m.type === 'button' && m.button) out.push({ ...base, kind: 'button', text: m.button.text, payload: m.button.payload });
        else if (m.type === 'interactive' && reply) out.push({ ...base, kind: 'button', text: reply.title, payload: reply.id });
        else out.push({ ...base, kind: 'unsupported' });
      }
    }
  }
  return out;
}
