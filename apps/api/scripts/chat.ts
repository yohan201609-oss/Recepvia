// Simulador de WhatsApp para desarrollo: escribes como paciente y ves lo que responde la clínica, sin Meta.
//   1. En .env: WA_GRAPH_URL=http://localhost:4000 (y reinicia la API)
//   2. Con la API corriendo: pnpm chat
// Hace de Meta en los dos sentidos: manda webhooks firmados a la API y recibe sus envíos en lugar de Graph.
import '../src/env.js';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import type { toPayload } from '../src/modules/channels/whatsapp/whatsapp.client.js';

const API_URL = process.env.API_URL || 'http://localhost:3001';
const PHONE_NUMBER_ID = 'demo-phone-number-id'; // la clínica del seed
const HELP = 'Escribe un mensaje, o el número de una opción para pulsarla. /soy <teléfono> cambia de paciente, /salir termina.';

type Outbound = { to: string } & ReturnType<typeof toPayload>;
type Option = { id: string; title: string; kind: 'button' | 'button_reply' | 'list_reply' };

const secret = process.env.WA_APP_SECRET;
const graphUrl = process.env.WA_GRAPH_URL;
if (!secret || !graphUrl || new URL(graphUrl).hostname !== 'localhost') {
  console.error('Falta en .env: WA_APP_SECRET (cualquier valor en local) y WA_GRAPH_URL=http://localhost:4000. Después reinicia la API.');
  process.exit(1);
}

let phone = '18095550101';
const optionsByPhone = new Map<string, Option[]>(); // las últimas opciones que vio cada paciente

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = () => {
  rl.setPrompt(`${phone} > `);
  rl.prompt(true);
};
const print = (text: string) => {
  process.stdout.write(`\r\x1b[K${text}\n`);
  ask();
};

/** Texto y opciones de un envío de la API, tal como los vería el paciente. */
function render(m: Outbound): { text: string; options: Option[] } {
  if (m.type === 'text') return { text: m.text!.body, options: [] };
  if (m.type === 'interactive') {
    const { body, action } = m.interactive!;
    if ('buttons' in action) return { text: body.text, options: action.buttons!.map((b) => ({ ...b.reply, kind: 'button_reply' })) };
    const rows = action.sections!.flatMap((s) => s.rows);
    return { text: body.text, options: rows.map((r) => ({ id: r.id, title: [r.title, r.description].filter(Boolean).join(' · '), kind: 'list_reply' })) };
  }
  // El texto y los títulos de los botones viven en la plantilla aprobada en Meta: aquí solo llegan variables y payloads.
  const titles: Record<string, string> = { CONFIRM: 'Confirmo', CHANGE: 'Necesito cambiar', WAITLIST: 'Lo quiero' };
  const { name, components } = m.template!;
  const params: { text?: string; payload?: string }[] = components.flatMap((c): object[] => c.parameters);
  const values = params.flatMap((p) => p.text ?? []);
  const payloads = params.flatMap((p) => p.payload ?? []);
  return {
    text: `[plantilla ${name}] ${values.join(' | ')}`,
    options: payloads.map((id) => ({ id, title: titles[id.split('|')[0]] ?? id, kind: 'button' })),
  };
}

const graph = createServer(async (req, res) => {
  try {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const message = JSON.parse(raw) as Outbound;
    const { text, options } = render(message);
    if (options.length) optionsByPhone.set(message.to, options);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ messages: [{ id: `wamid.sim.${randomUUID()}` }] }));
    print([`clínica → ${message.to}: ${text}`, ...options.map((o, i) => `   ${i + 1}) ${o.title}`)].join('\n'));
  } catch (e) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: { message: String(e) } }));
    print(`No pude leer un envío de la API: ${String(e)}`);
  }
});

async function sendToApi(content: object) {
  const message = { from: phone, id: `wamid.sim.${randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), ...content };
  const value = {
    metadata: { phone_number_id: PHONE_NUMBER_ID },
    contacts: [{ wa_id: phone, profile: { name: `Paciente ${phone.slice(-4)}` } }],
    messages: [message],
  };
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value }] }] });
  const signature = `sha256=${createHmac('sha256', secret!).update(body).digest('hex')}`;
  try {
    const res = await fetch(`${API_URL}/webhooks/whatsapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature },
      body,
    });
    if (!res.ok) print(`La API respondió ${res.status}. Si es 401, reiníciala: tiene otro WA_APP_SECRET.`);
  } catch {
    print(`No hay API en ${API_URL}. Arráncala con: pnpm dev:api`);
  }
}

rl.on('line', (input) => {
  const line = input.trim();
  const option = /^\d+$/.test(line) ? optionsByPhone.get(phone)?.[Number(line) - 1] : undefined;
  if (line === '/salir') return rl.close();
  if (line.startsWith('/soy')) {
    const digits = line.replace(/\D/g, '');
    if (/^\d{10,15}$/.test(digits)) phone = digits;
    else console.log('Uso: /soy 18095550102');
  } else if (line.startsWith('/')) console.log(HELP);
  else if (option) {
    console.log(`(pulsas "${option.title}")`);
    const { id, title, kind } = option;
    void sendToApi(
      kind === 'button' ? { type: 'button', button: { payload: id, text: title } } : { type: 'interactive', interactive: { type: kind, [kind]: { id, title } } },
    );
  } else if (line) void sendToApi({ type: 'text', text: { body: line } });
  ask();
});
rl.on('close', () => process.exit(0));

graph.on('error', (e) => {
  console.error(`No pude abrir ${graphUrl}: ${e.message}. ¿Hay otro simulador abierto?`);
  process.exit(1);
});
graph.listen(Number(new URL(graphUrl).port || 80), 'localhost', () => {
  if (!process.env.ANTHROPIC_API_KEY || !process.env.ANTHROPIC_MODEL)
    console.log('Aviso: sin ANTHROPIC_API_KEY y ANTHROPIC_MODEL en .env, el agente no contesta texto libre (los botones, BAJA/ALTA y urgencias sí).');
  console.log(HELP);
  ask();
});
