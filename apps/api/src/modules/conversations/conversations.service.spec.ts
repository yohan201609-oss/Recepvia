// Integración contra Postgres (requiere `pnpm db:up`). WhatsApp se sustituye por un cliente falso que guarda lo enviado.
import { PrismaService } from '../../prisma.service.js';
import { at, createTestClinic, deleteTestClinic, MONDAY } from '../../testing/fixtures.js';
import type { InboundMessage } from '../channels/whatsapp/webhook.js';
import type { OutboundContent, WhatsAppClient } from '../channels/whatsapp/whatsapp.client.js';
import { SchedulingService } from '../scheduling/scheduling.service.js';
import { AgentService } from '../agent/agent.service.js';
import { ClinicService } from '../clinic/clinic.service.js';
import { ProposalsService } from '../proposals/proposals.service.js';
import { FakeClaude } from '../../testing/fake-claude.js';
import { decodeAction, encodeAction } from './actions.js';
import { ConversationsService } from './conversations.service.js';
import { MessengerService } from './messenger.service.js';

const prisma = new PrismaService();
const scheduling = new SchedulingService(prisma);
const sent: { to: string; content: OutboundContent }[] = [];
const fakeWhatsApp = {
  send: async (_creds: unknown, to: string, content: OutboundContent) => {
    sent.push({ to, content });
    return `wamid.out.${crypto.randomUUID()}`;
  },
} as unknown as WhatsAppClient;
const messenger = new MessengerService(prisma, fakeWhatsApp);
const proposals = new ProposalsService(prisma, scheduling);
const agent = new AgentService(prisma, new ClinicService(prisma), scheduling, proposals, new FakeClaude());
const conversations = new ConversationsService(prisma, scheduling, messenger, agent, proposals);

const NOW = at('2030-01-04', '10:00'); // viernes
let f: Awaited<ReturnType<typeof createTestClinic>>;
const PHONE = ['+18095550000', '+18095550001'];

const inbound = (over: Partial<InboundMessage>): InboundMessage => ({
  phoneNumberId: f.clinic.waPhoneNumberId,
  waMessageId: `wamid.in.${crypto.randomUUID()}`,
  from: PHONE[0],
  timestamp: NOW.toISOString(),
  kind: 'text',
  ...over,
});
const press = (payload: string, from = PHONE[0]) => conversations.handleInbound(inbound({ kind: 'button', payload, from }), NOW);
const say = (text: string, from = PHONE[0]) => conversations.handleInbound(inbound({ text, from }), NOW);
const lastText = () => {
  const c = sent.at(-1)?.content;
  return c && 'text' in c ? c.text : '';
};
const book = (patientId: string, hhmm: string) =>
  scheduling.book(f.clinicId, { patientId, serviceId: f.serviceId, professionalId: f.professionalId, startsAt: at(MONDAY, hhmm), source: 'STAFF' }, NOW);

beforeAll(async () => {
  f = await createTestClinic(prisma, 2);
  // Un primer mensaje deja a los pacientes del fixture con conversación abierta y el aviso de privacidad ya enviado.
  for (const from of PHONE) await say('Hola', from);
  sent.length = 0;
});

afterAll(async () => {
  await deleteTestClinic(prisma, f.clinicId);
  await prisma.$disconnect();
});

describe('ConversationsService (Postgres)', () => {
  it('primer mensaje de un paciente nuevo: lo crea con optInAt, guarda el mensaje y envía el aviso de privacidad', async () => {
    const msg = inbound({ from: '+18095559999', text: 'Buenas', profileName: 'Pedro' });
    await conversations.handleInbound(msg, NOW);

    const patient = await prisma.patient.findUniqueOrThrow({ where: { clinicId_phone: { clinicId: f.clinicId, phone: '+18095559999' } } });
    expect(patient.name).toBe('Pedro');
    expect(patient.optInAt).toEqual(NOW);
    expect(sent.at(-1)?.to).toBe('+18095559999');
    // Aviso de privacidad primero; luego responde el agente al "Buenas".
    const texts = sent.filter((s) => s.to === '+18095559999').map((s) => ('text' in s.content ? s.content.text : ''));
    expect(texts[0]).toContain('Ley 172-13');
    expect(texts).toHaveLength(2);
    const cost = await prisma.messageCostLog.findMany({ where: { clinicId: f.clinicId } });
    expect(cost.length).toBeGreaterThanOrEqual(2);
    expect(new Set(cost.map((c) => c.category))).toEqual(new Set(['SERVICE']));

    // Meta reintenta el mismo mensaje: no se procesa dos veces.
    const before = sent.length;
    await conversations.handleInbound(msg, NOW);
    expect(sent.length).toBe(before);
    expect(await prisma.message.count({ where: { waMessageId: msg.waMessageId } })).toBe(1);
  });

  it('paciente creado desde el panel: recibe el aviso en su primer mensaje y no en el segundo', async () => {
    const phone = '+18095559998';
    const { id } = await prisma.patient.create({ data: { clinicId: f.clinicId, phone, name: 'Rosa' } });
    const notices = () => sent.filter((s) => s.to === phone && 'text' in s.content && s.content.text.includes('Ley 172-13')).length;
    await say('Hola', phone);
    expect(notices()).toBe(1);
    expect((await prisma.patient.findUniqueOrThrow({ where: { id } })).optInAt).toEqual(NOW);
    await say('Hola otra vez', phone);
    expect(notices()).toBe(1);
  });

  it('BAJA / "no más!" desactivan los recordatorios y ALTA los reactiva', async () => {
    const patient = () => prisma.patient.findUniqueOrThrow({ where: { id: f.patientIds[0] } });
    await say('Baja');
    expect((await patient()).optOutAt).toEqual(NOW);
    expect(lastText()).toContain('no te enviaremos');
    await say('alta');
    expect((await patient()).optOutAt).toBeNull();
    await say('No más!');
    expect((await patient()).optOutAt).toEqual(NOW);
    await say('ALTA');
  });

  it('"Confirmo" confirma solo una cita propia', async () => {
    const mine = await book(f.patientIds[0], '08:00');
    const other = await book(f.patientIds[1], '10:00');

    await press(encodeAction({ action: 'CONFIRM', appointmentId: mine.id }));
    expect(lastText()).toContain('queda confirmada');
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: mine.id } })).status).toBe('CONFIRMED');

    await press(encodeAction({ action: 'CONFIRM', appointmentId: other.id }));
    expect(lastText()).toContain('No encontré esa cita');
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('BOOKED');
  });

  it('"Necesito cambiar" ofrece una lista de horarios; elegir uno reprograma la cita', async () => {
    const appt = await book(f.patientIds[0], '14:00');
    await press(encodeAction({ action: 'CHANGE', appointmentId: appt.id }));

    const list = sent.at(-1)?.content;
    if (list?.type !== 'list') throw new Error('se esperaba una lista');
    expect(list.rows.at(-1)?.title).toBe('Cancelar cita');
    const first = decodeAction(list.rows[0].id);
    if (first?.action !== 'RESCHEDULE') throw new Error('se esperaba RESCHEDULE');
    expect(first.startsAt).toEqual(at('2030-01-04', '10:30')); // primer hueco estrictamente después de "ahora"

    await press(list.rows[0].id);
    expect(lastText()).toContain('quedó para el vie 4 ene, 10:30 am');
    const moved = await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } });
    expect(moved.startsAt).toEqual(at('2030-01-04', '10:30'));

    // Cancelar desde la misma lista.
    await press(list.rows.at(-1)!.id);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } })).status).toBe('CANCELLED');
  });

  it('lista de espera: el primero que pulsa "Lo quiero" se queda el hueco', async () => {
    const entries = await Promise.all(
      f.patientIds.map((patientId) =>
        prisma.waitlistEntry.create({ data: { clinicId: f.clinicId, patientId, serviceId: f.serviceId, status: 'OFFERED' } }),
      ),
    );
    const offer = (i: number) =>
      encodeAction({ action: 'WAITLIST', entryId: entries[i].id, professionalId: f.professionalId, startsAt: at(MONDAY, '16:00') });

    await press(offer(0), PHONE[0]);
    expect(lastText()).toContain('Te agendamos');
    await press(offer(1), PHONE[1]);
    expect(lastText()).toContain('ya lo tomó otra persona');

    const booked = await prisma.appointment.findMany({ where: { clinicId: f.clinicId, startsAt: at(MONDAY, '16:00') } });
    expect(booked.map((a) => [a.patientId, a.source])).toEqual([[f.patientIds[0], 'WAITLIST']]);
    expect((await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: entries[0].id } })).status).toBe('BOOKED');
    expect((await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: entries[1].id } })).status).toBe('OFFERED');
  });

  it('mensajes no soportados reciben una respuesta fija', async () => {
    await conversations.handleInbound(inbound({ kind: 'unsupported' }), NOW);
    expect(lastText()).toContain('solo puedo leer mensajes de texto');
  });

  it('fuera de la ventana de 24 h solo se envían plantillas', async () => {
    const clinic = f.clinic;
    const patient = await prisma.patient.findUniqueOrThrow({ where: { id: f.patientIds[0] } });
    const conversation = await prisma.conversation.findUniqueOrThrow({ where: { clinicId_patientId: { clinicId: f.clinicId, patientId: patient.id } } });
    const later = new Date(+NOW + 25 * 3_600_000);
    await expect(messenger.send({ clinic, patient, conversation }, { type: 'text', text: 'hola' }, later)).rejects.toThrow('24 h');
    await messenger.send(
      { clinic, patient, conversation },
      { type: 'template', name: 'recordatorio_24h', language: 'es', params: ['María'], buttonPayloads: ['CONFIRM|x'], category: 'UTILITY' },
      later,
    );
    const log = await prisma.messageCostLog.findFirstOrThrow({ where: { clinicId: f.clinicId, template: 'recordatorio_24h' } });
    expect(log.category).toBe('UTILITY');
  });
});
