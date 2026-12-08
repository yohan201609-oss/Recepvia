import { createHmac } from 'node:crypto';
import { isValidSignature, parseWebhook } from './webhook.js';

const SECRET = 'app-secret';
const sign = (body: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

const webhook = (messages: object[], extra: object = {}) => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '18095550000', phone_number_id: 'PN1' },
            contacts: [{ wa_id: '18091234567', profile: { name: 'María' } }],
            messages,
            ...extra,
          },
        },
      ],
    },
  ],
});
const msg = (fields: object) => ({ from: '18091234567', id: 'wamid.1', timestamp: '1894017600', ...fields });

describe('firma X-Hub-Signature-256', () => {
  const body = JSON.stringify(webhook([]));
  it('acepta la firma correcta', () => expect(isValidSignature(Buffer.from(body), sign(body), SECRET)).toBe(true));
  it('rechaza un cuerpo alterado', () => expect(isValidSignature(Buffer.from(`${body} `), sign(body), SECRET)).toBe(false));
  it('rechaza otro secreto, sin cabecera, cabecera rara o secreto vacío', () => {
    expect(isValidSignature(Buffer.from(body), sign(body, 'otro'), SECRET)).toBe(false);
    expect(isValidSignature(Buffer.from(body), undefined, SECRET)).toBe(false);
    expect(isValidSignature(Buffer.from(body), 'sha256=abc', SECRET)).toBe(false);
    expect(isValidSignature(Buffer.from(body), sign(body, ''), '')).toBe(false);
  });
});

describe('parseWebhook', () => {
  it('texto: normaliza teléfono, nombre y fecha', () => {
    expect(parseWebhook(webhook([msg({ type: 'text', text: { body: 'Hola' } })]))).toEqual([
      {
        phoneNumberId: 'PN1',
        waMessageId: 'wamid.1',
        from: '+18091234567',
        profileName: 'María',
        timestamp: '2030-01-07T12:00:00.000Z',
        kind: 'text',
        text: 'Hola',
      },
    ]);
  });

  it('botón de plantilla, botón interactivo y fila de lista → kind button con payload', () => {
    const parsed = parseWebhook(
      webhook([
        msg({ type: 'button', button: { payload: 'CONFIRM|a1', text: 'Confirmo' } }),
        msg({ id: 'wamid.2', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'CHANGE|a1', title: 'Cambiar' } } }),
        msg({ id: 'wamid.3', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'CANCEL|a1', title: 'Cancelar' } } }),
      ]),
    );
    expect(parsed.map((m) => [m.kind, m.payload, m.text])).toEqual([
      ['button', 'CONFIRM|a1', 'Confirmo'],
      ['button', 'CHANGE|a1', 'Cambiar'],
      ['button', 'CANCEL|a1', 'Cancelar'],
    ]);
  });

  it('imagen u otros tipos → unsupported', () => {
    expect(parseWebhook(webhook([msg({ type: 'image', image: { id: 'm1' } })]))[0].kind).toBe('unsupported');
  });

  it('ignora estados de entrega y cuerpos sin forma esperada', () => {
    expect(parseWebhook(webhook([], { messages: undefined, statuses: [{ id: 'wamid.x', status: 'delivered' }] }))).toEqual([]);
    expect(parseWebhook(null)).toEqual([]);
    expect(parseWebhook({ entry: [{ changes: [{ value: {} }] }] })).toEqual([]);
  });
});
