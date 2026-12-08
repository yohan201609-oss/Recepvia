// Integración contra Postgres y Redis de docker-compose (`pnpm db:up`). Cola BullMQ real con nombre único
// (sin worker: los jobs se inspeccionan y se ejecutan a mano). WhatsApp se sustituye por un cliente falso.
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { Appointment } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma.service.js';
import { FakeClaude } from '../../testing/fake-claude.js';
import { at, createTestClinic, deleteTestClinic } from '../../testing/fixtures.js';
import { AgentService } from '../agent/agent.service.js';
import type { InboundMessage } from '../channels/whatsapp/webhook.js';
import type { OutboundContent, WhatsAppClient } from '../channels/whatsapp/whatsapp.client.js';
import { ClinicService } from '../clinic/clinic.service.js';
import { decodeAction } from '../conversations/actions.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import { MessengerService } from '../conversations/messenger.service.js';
import { ProposalsService } from '../proposals/proposals.service.js';
import { SchedulingService } from '../scheduling/scheduling.service.js';
import { freedSlotJobId, JOB, planReminders, reminderJobId, type ReminderJob, type WaitlistOfferJob } from './jobs.js';
import { ProactiveService } from './proactive.service.js';
import { RemindersProcessor } from './reminders.processor.js';
import { RemindersService } from './reminders.service.js';

const prisma = new PrismaService();
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
const queue = new Queue(`reminders-test-${crypto.randomUUID()}`, { connection: redis });
const scheduling = new SchedulingService(prisma);
const reminders = new RemindersService(queue, scheduling);
reminders.register();

const sent: { to: string; content: OutboundContent }[] = [];
const fakeWhatsApp = {
  send: async (_creds: unknown, to: string, content: OutboundContent) => {
    sent.push({ to, content });
    return `wamid.out.${crypto.randomUUID()}`;
  },
} as unknown as WhatsAppClient;
const messenger = new MessengerService(prisma, fakeWhatsApp);
const proactive = new ProactiveService(prisma, scheduling, messenger);
const proposals = new ProposalsService(prisma, scheduling);
const conversations = new ConversationsService(
  prisma,
  scheduling,
  messenger,
  new AgentService(prisma, new ClinicService(prisma), scheduling, proposals, new FakeClaude()),
  proposals,
);

const NOW = at('2030-01-04', '10:00'); // viernes 10:00 a. m. en Santo Domingo (14:00 UTC)
let f: Awaited<ReturnType<typeof createTestClinic>>;

const book = (i: number, startsAt: Date, now = NOW) =>
  scheduling.book(f.clinicId, { patientId: f.patientIds[i], serviceId: f.serviceId, professionalId: f.professionalId, startsAt, source: 'STAFF' }, now);
const job = (appt: Appointment, kind: '24h' | '2h') => queue.getJob(reminderJobId(appt.id, kind));
const templates = (to: string) => sent.filter((s) => s.to === to && s.content.type === 'template').map((s) => s.content);

beforeAll(async () => {
  f = await createTestClinic(prisma, 4);
  await prisma.patient.update({ where: { id: f.patientIds[0] }, data: { name: 'María Gómez' } });
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await redis.quit();
  await deleteTestClinic(prisma, f.clinicId);
  await prisma.$disconnect();
});

describe('Recordatorios (Postgres + Redis)', () => {
  it('planReminders omite los que ya pasaron', () => {
    const startsAt = at('2030-01-10', '09:00');
    expect(planReminders(startsAt, NOW).map((r) => r.kind)).toEqual(['24h', '2h']);
    expect(planReminders(startsAt, at('2030-01-09', '12:00')).map((r) => r.kind)).toEqual(['2h']); // faltan 21 h
    expect(planReminders(startsAt, at('2030-01-10', '07:30'))).toEqual([]);
  });

  it('al agendar programa 24 h y 2 h antes, en hora de Santo Domingo; al mover los reemplaza; al cancelar los quita', async () => {
    const appt = await book(0, at('2030-01-10', '09:00')); // jueves 9:00 a. m. RD = 13:00 UTC

    const j24 = await job(appt, '24h');
    const j2 = await job(appt, '2h');
    expect(j24?.name).toBe(JOB.reminder);
    expect(j24?.data).toEqual({ clinicId: f.clinicId, appointmentId: appt.id, kind: '24h', startsAt: '2030-01-10T13:00:00.000Z' });
    // Disparo: miércoles 9:00 a. m. RD (13:00 UTC) y jueves 7:00 a. m. RD (11:00 UTC).
    expect(new Date(+NOW + (j24?.delay ?? 0)).toISOString()).toBe('2030-01-09T13:00:00.000Z');
    expect(new Date(+NOW + (j2?.delay ?? 0)).toISOString()).toBe('2030-01-10T11:00:00.000Z');

    await scheduling.reschedule(f.clinicId, { appointmentId: appt.id, newStartsAt: at('2030-01-10', '15:00') }, NOW);
    const moved = await job(appt, '24h');
    expect(moved?.data.startsAt).toBe('2030-01-10T19:00:00.000Z');
    expect(new Date(+NOW + (moved?.delay ?? 0)).toISOString()).toBe('2030-01-09T19:00:00.000Z');
    expect(new Date(+NOW + ((await job(appt, '2h'))?.delay ?? 0)).toISOString()).toBe('2030-01-10T17:00:00.000Z');
    // El hueco que quedó libre (9:00) se ofrece a la lista de espera.
    expect((await queue.getJob(freedSlotJobId(f.professionalId, at('2030-01-10', '09:00'))))?.name).toBe(JOB.waitlistOffer);

    await scheduling.cancel(f.clinicId, { appointmentId: appt.id }, NOW);
    expect(await job(appt, '24h')).toBeUndefined();
    expect(await job(appt, '2h')).toBeUndefined();
    const offer = await queue.getJob(freedSlotJobId(f.professionalId, at('2030-01-10', '15:00')));
    expect(offer?.data).toMatchObject({ serviceId: f.serviceId, startsAt: '2030-01-10T19:00:00.000Z', freedByPatientId: f.patientIds[0] });
  });

  it('cita con menos de 24 h: solo el de 2 h', async () => {
    const appt = await book(1, at('2030-01-07', '09:00'), at('2030-01-06', '18:00')); // domingo 6:00 p. m. para lunes 9:00 a. m.
    expect(await job(appt, '24h')).toBeUndefined();
    expect(await job(appt, '2h')).toBeDefined();
  });

  it('envía la plantilla con fecha y hora locales y botones; registra el costo UTILITY', async () => {
    const appt = await book(0, at('2030-01-11', '08:00')); // viernes 8:00 a. m. RD
    const data = (await job(appt, '24h'))?.data as ReminderJob;
    expect(await proactive.sendReminder(data, at('2030-01-10', '08:00'))).toBe('SENT');

    const [tpl] = templates('+18095550000').slice(-1);
    if (tpl?.type !== 'template') throw new Error('se esperaba plantilla');
    expect(tpl).toMatchObject({ name: 'recordatorio_24h', language: 'es', category: 'UTILITY' });
    expect(tpl.params).toEqual(['María', 'Limpieza', 'viernes 11 de enero', '8:00 am', 'Clínica de prueba']);
    expect(tpl.buttonPayloads?.map((p) => decodeAction(p))).toEqual([
      { action: 'CONFIRM', appointmentId: appt.id },
      { action: 'CHANGE', appointmentId: appt.id },
    ]);
    const cost = await prisma.messageCostLog.findFirstOrThrow({ where: { clinicId: f.clinicId, template: 'recordatorio_24h' } });
    expect(cost.category).toBe('UTILITY');

    const two = (await job(appt, '2h'))?.data as ReminderJob;
    expect(await proactive.sendReminder(two, at('2030-01-11', '06:00'))).toBe('SENT');
    const [last] = templates('+18095550000').slice(-1);
    expect(last?.type === 'template' && last.buttonPayloads?.length).toBe(1); // sin "Necesito cambiar"

    // Revalida al ejecutar: BAJA, cita movida o cancelada → no envía.
    await prisma.patient.update({ where: { id: f.patientIds[0] }, data: { optOutAt: NOW } });
    expect(await proactive.sendReminder(data, at('2030-01-10', '08:00'))).toBe('SKIPPED_OPT_OUT');
    await prisma.patient.update({ where: { id: f.patientIds[0] }, data: { optOutAt: null } });
    expect(await proactive.sendReminder({ ...data, startsAt: '2030-01-11T13:00:00.000Z' }, at('2030-01-10', '08:00'))).toBe('SKIPPED_MOVED');
    await scheduling.cancel(f.clinicId, { appointmentId: appt.id }, NOW);
    expect(await proactive.sendReminder(data, at('2030-01-10', '08:00'))).toBe('SKIPPED_INACTIVE');
  });

  it('lista de espera: al cancelar se ofrece el hueco; si dos pulsan "Lo quiero", solo uno se lo queda', async () => {
    const [, b, c, d] = f.patientIds;
    await scheduling.joinWaitlist(f.clinicId, { patientId: b, serviceId: f.serviceId });
    await scheduling.joinWaitlist(f.clinicId, { patientId: c, serviceId: f.serviceId });
    await prisma.patient.update({ where: { id: c }, data: { name: 'Carlos' } });
    // Los dos tienen conversación abierta (escribieron antes), así los botones les llegan.
    const inbound = (from: string, over: Partial<InboundMessage>): InboundMessage => ({
      phoneNumberId: f.clinic.waPhoneNumberId,
      waMessageId: `wamid.in.${crypto.randomUUID()}`,
      from,
      timestamp: NOW.toISOString(),
      kind: 'text',
      text: 'Hola',
      ...over,
    });

    const appt = await book(3, at('2030-01-08', '10:00'));
    await scheduling.cancel(f.clinicId, { appointmentId: appt.id, patientId: d }, NOW);
    const offerJob = await queue.getJob(freedSlotJobId(f.professionalId, at('2030-01-08', '10:00')));
    expect(await new RemindersProcessor(proactive).process(offerJob!)).toBe(2);

    const offers = ['+18095550001', '+18095550002'].map((to) => {
      const [tpl] = templates(to).slice(-1);
      if (tpl?.type !== 'template') throw new Error('se esperaba plantilla');
      expect(tpl.name).toBe('hueco_disponible');
      expect(tpl.params.slice(1, 4)).toEqual(['Limpieza', 'martes 8 de enero', '10:00 am']);
      return tpl.buttonPayloads![0];
    });
    expect(templates('+18095550003')).toEqual([]); // quien canceló no recibe la oferta
    expect((await prisma.waitlistEntry.findMany({ where: { clinicId: f.clinicId, status: 'OFFERED' } })).length).toBe(2);

    await Promise.all([
      conversations.handleInbound(inbound('+18095550001', { kind: 'button', payload: offers[0], text: 'Lo quiero' }), NOW),
      conversations.handleInbound(inbound('+18095550002', { kind: 'button', payload: offers[1], text: 'Lo quiero' }), NOW),
    ]);
    const winners = await prisma.appointment.findMany({ where: { clinicId: f.clinicId, startsAt: at('2030-01-08', '10:00'), status: 'BOOKED' } });
    expect(winners).toHaveLength(1);
    expect(winners[0].source).toBe('WAITLIST');
    const texts = sent.filter((s) => s.content.type === 'text').map((s) => ('text' in s.content ? s.content.text : ''));
    expect(texts.some((t) => t.includes('Te agendamos'))).toBe(true);
    expect(texts.some((t) => t.includes('ya lo tomó otra persona'))).toBe(true);
    // El ganador ya tiene sus recordatorios programados.
    expect(await job(winners[0], '24h')).toBeDefined();

    // Si el hueco ya no está libre, una oferta repetida no envía nada.
    expect(await proactive.offerFreedSlot(offerJob!.data as WaitlistOfferJob, NOW)).toBe(0);
  });

  it('inasistencias: el job diario marca NO_SHOW las citas activas ya terminadas', async () => {
    const appt = await book(2, at('2030-01-14', '08:00'));
    // Limitado a esta clínica: los demás tests corren en paralelo sobre la misma base.
    expect(await proactive.markNoShows(at('2030-01-14', '21:00'), [f.clinicId])).toBeGreaterThanOrEqual(1);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } })).status).toBe('NO_SHOW');
  });
});
