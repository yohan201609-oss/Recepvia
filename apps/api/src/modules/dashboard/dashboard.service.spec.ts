// Integración contra Postgres (requiere `pnpm db:up`). WhatsApp se sustituye por un cliente falso.
import { NotFoundException } from '@nestjs/common';
import { normalizePhone } from '../../common/phone.js';
import { PrismaService } from '../../prisma.service.js';
import { at, createTestClinic, deleteTestClinic, MONDAY } from '../../testing/fixtures.js';
import type { OutboundContent, WhatsAppClient } from '../channels/whatsapp/whatsapp.client.js';
import { MessengerService, OutsideWindowError } from '../conversations/messenger.service.js';
import { SchedulingError, SchedulingService } from '../scheduling/scheduling.service.js';
import { schemas } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

const prisma = new PrismaService();
const scheduling = new SchedulingService(prisma);
const sent: OutboundContent[] = [];
const fakeWhatsApp = {
  send: async (_c: unknown, _to: string, content: OutboundContent) => (sent.push(content), `wamid.out.${crypto.randomUUID()}`),
} as unknown as WhatsAppClient;
const dashboard = new DashboardService(prisma, scheduling, new MessengerService(prisma, fakeWhatsApp));

const BEFORE = at('2030-01-04', '10:00'); // viernes anterior al lunes de las citas
const AFTER = at(MONDAY, '20:00');
let f: Awaited<ReturnType<typeof createTestClinic>>;
let other: Awaited<ReturnType<typeof createTestClinic>>;
const errCode = (p: Promise<unknown>) =>
  p.then(() => 'OK', (e: unknown) => (e instanceof SchedulingError ? e.code : e instanceof NotFoundException ? 'HTTP_404' : e instanceof OutsideWindowError ? 'WINDOW' : String(e)));
const newAppt = (phone: string, time: string, name: string | null = null) =>
  dashboard.createAppointment(f.clinicId, { phone, name, serviceId: f.serviceId, professionalId: f.professionalId, date: MONDAY, time }, BEFORE);

beforeAll(async () => {
  f = await createTestClinic(prisma);
  other = await createTestClinic(prisma);
});

afterAll(async () => {
  await deleteTestClinic(prisma, f.clinicId);
  await deleteTestClinic(prisma, other.clinicId);
  await prisma.$disconnect();
});

describe('panel: agenda', () => {
  it('normaliza teléfonos dominicanos a E.164', () => {
    expect(normalizePhone('809-555-1234')).toBe('+18095551234');
    expect(normalizePhone('1 (829) 555 1234')).toBe('+18295551234');
    expect(normalizePhone('+34 600 000 000')).toBe('+34600000000');
    expect(normalizePhone('5551234')).toBeNull();
  });

  it('crea la cita manual con hora local, reutiliza el paciente por teléfono y respeta no_overlap', async () => {
    const a = await newAppt('809 555 7000', '09:00', 'Ana Paciente');
    expect(+a.startsAt).toBe(+at(MONDAY, '09:00'));
    expect(a.source).toBe('STAFF');
    const b = await newAppt('+18095557000', '11:00');
    expect(b.patientId).toBe(a.patientId);
    expect((await prisma.patient.findUniqueOrThrow({ where: { id: a.patientId } })).name).toBe('Ana Paciente');
    expect(await errCode(newAppt('8095557001', '09:30'))).toBe('SLOT_TAKEN');
    expect(await errCode(newAppt('12', '10:00'))).toBe('INVALID');
  });

  it('una reserva rechazada no crea ni renombra pacientes; otro nombre con el mismo teléfono avisa', async () => {
    const name = async (phone: string) => (await prisma.patient.findUnique({ where: { clinicId_phone: { clinicId: f.clinicId, phone } } }))?.name;
    expect(await errCode(newAppt('8095557000', '09:30', 'Nombre Equivocado'))).toBe('INVALID'); // es de Ana
    expect(await errCode(newAppt('8095557000', '13:00', 'Ana Paciente'))).toBe('OUTSIDE_HOURS'); // almuerzo del fixture
    expect(await name('+18095557000')).toBe('Ana Paciente');
    expect(await errCode(newAppt('8095557009', '09:30', 'Nuevo'))).toBe('SLOT_TAKEN');
    expect(await name('+18095557009')).toBeUndefined(); // no quedó creado
    expect(await errCode(newAppt('809 555 7000', '10:00', '  ana  PACIENTE '))).toBe('OK'); // mismo nombre, otra forma
    await prisma.appointment.deleteMany({ where: { clinicId: f.clinicId, startsAt: at(MONDAY, '10:00') } });
  });

  it('la agenda devuelve solo el rango local pedido y los bloqueos', async () => {
    await dashboard.createTimeOff(f.clinicId, { professionalId: null, from: `${MONDAY}T15:00`, to: `${MONDAY}T16:00`, reason: 'Reunión' });
    const monday = await dashboard.agenda(f.clinicId, MONDAY, MONDAY);
    expect(monday.appointments.map((a) => +a.startsAt)).toEqual([+at(MONDAY, '09:00'), +at(MONDAY, '11:00')]);
    expect(monday.appointments[0].patient.name).toBe('Ana Paciente');
    expect(monday.timeOff).toHaveLength(1);
    expect(monday.services[0].professionalIds).toEqual([f.professionalId]);
    expect((await dashboard.agenda(f.clinicId, '2030-01-08', '2030-01-08')).appointments).toEqual([]);
    expect(await errCode(dashboard.agenda(f.clinicId, '2030-01-08', MONDAY))).toBe('INVALID');
  });

  it('un bloqueo impide agendar en ese tramo; se puede borrar, pero no el de otra clínica', async () => {
    expect(await errCode(newAppt('8095557002', '15:00'))).toBe('OUTSIDE_HOURS');
    const [block] = (await dashboard.agenda(f.clinicId, MONDAY, MONDAY)).timeOff;
    expect(await errCode(dashboard.deleteTimeOff(other.clinicId, block.id))).toBe('HTTP_404');
    await dashboard.deleteTimeOff(f.clinicId, block.id);
    expect(await errCode(newAppt('8095557002', '15:00'))).toBe('OK');
    expect(await errCode(dashboard.createTimeOff(f.clinicId, { professionalId: null, from: `${MONDAY}T10:00`, to: `${MONDAY}T09:00`, reason: null }))).toBe('INVALID');
    expect(await errCode(dashboard.createTimeOff(f.clinicId, { professionalId: other.professionalId, from: `${MONDAY}T10:00`, to: `${MONDAY}T11:00`, reason: null }))).toBe('NOT_FOUND');
  });

  it('bloquear un tramo con citas avisa con la lista; con force se bloquea y las citas siguen', async () => {
    const block = (professionalId: string | null, force = false) =>
      dashboard.createTimeOff(f.clinicId, { professionalId, from: `${MONDAY}T08:30`, to: `${MONDAY}T09:30`, reason: null, force });
    const err = await block(null).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SchedulingError);
    expect((err as SchedulingError).code).toBe('SLOT_TAKEN');
    expect((err as SchedulingError).message).toContain('Hay 1 cita en ese horario');
    expect((err as SchedulingError).message).toContain('Ana Paciente');
    expect(await errCode(block(f.professionalId))).toBe('SLOT_TAKEN');
    const created = await block(f.professionalId, true);
    expect((await dashboard.agenda(f.clinicId, MONDAY, MONDAY)).appointments.find((a) => +a.startsAt === +at(MONDAY, '09:00'))?.status).toBe('BOOKED');
    await dashboard.deleteTimeOff(f.clinicId, created.id);
  });

  it('completada / no vino solo en citas ya empezadas y de la propia clínica; cancelar libera el hueco', async () => {
    const appt = await newAppt('8095557003', '16:00');
    expect(await errCode(dashboard.setOutcome(f.clinicId, appt.id, 'COMPLETED', BEFORE))).toBe('INVALID');
    expect(await errCode(dashboard.setOutcome(other.clinicId, appt.id, 'COMPLETED', AFTER))).toBe('NOT_FOUND');
    expect((await dashboard.setOutcome(f.clinicId, appt.id, 'NO_SHOW', AFTER)).status).toBe('NO_SHOW');
    expect((await dashboard.setOutcome(f.clinicId, appt.id, 'COMPLETED', AFTER)).status).toBe('COMPLETED'); // corrige

    const later = await newAppt('8095557004', '17:00');
    expect(await errCode(dashboard.cancel(other.clinicId, later.id, BEFORE))).toBe('NOT_FOUND');
    // Sin conversación (paciente creado en el panel) no hay ventana de 24 h: recepción tiene que llamarle.
    expect(await dashboard.cancel(f.clinicId, later.id, BEFORE)).toMatchObject({ status: 'CANCELLED', patientNotified: false });
    expect(await errCode(dashboard.setOutcome(f.clinicId, later.id, 'COMPLETED', AFTER))).toBe('NOT_FOUND');
    expect(await errCode(newAppt('8095557005', '17:00'))).toBe('OK');
  });
});

describe('panel: conversaciones', () => {
  let convId: string;

  beforeAll(async () => {
    const patient = await prisma.patient.findFirstOrThrow({ where: { clinicId: f.clinicId, phone: '+18095557000' } });
    // Como queda tras un traspaso del agente: modo HUMAN, pendiente y con su respuesta (OUT) como último mensaje.
    const conv = await prisma.conversation.create({ data: { clinicId: f.clinicId, patientId: patient.id, lastInboundAt: BEFORE, mode: 'HUMAN', attentionSince: BEFORE } });
    convId = conv.id;
    await prisma.message.create({ data: { conversationId: conv.id, direction: 'IN', type: 'text', body: 'Quiero hablar con alguien' } });
    await prisma.message.create({ data: { conversationId: conv.id, direction: 'OUT', type: 'text', body: 'Te comunico con el equipo.' } });
  });

  it('marca la que espera a una persona y la pone primero', async () => {
    const list = await dashboard.conversations(f.clinicId);
    expect(list[0]).toMatchObject({ id: convId, needsHuman: true, lastMessage: { direction: 'OUT' } });
    expect(await dashboard.pendingCount(f.clinicId)).toBe(1);
    expect(await dashboard.conversations(other.clinicId)).toEqual([]);
    expect(await dashboard.pendingCount(other.clinicId)).toBe(0);
  });

  it('tomar el control no la da por atendida; devolverla al agente sí', async () => {
    await dashboard.setMode(f.clinicId, convId, 'HUMAN');
    expect(await dashboard.pendingCount(f.clinicId)).toBe(1);
    await dashboard.setMode(f.clinicId, convId, 'AGENT');
    expect(await dashboard.pendingCount(f.clinicId)).toBe(0);
    await prisma.conversation.update({ where: { id: convId }, data: { mode: 'HUMAN', attentionSince: BEFORE } });
  });

  it('responder envía por WhatsApp dentro de la ventana y deja de "necesitar humano"', async () => {
    await prisma.conversation.update({ where: { id: convId }, data: { mode: 'AGENT' } }); // sigue pendiente
    const now = new Date(+BEFORE + 60_000);
    await dashboard.reply(f.clinicId, convId, 'Hola, soy Marta de recepción.', now);
    expect(sent.at(-1)).toEqual({ type: 'text', text: 'Hola, soy Marta de recepción.' });
    const thread = await dashboard.conversation(f.clinicId, convId, now);
    expect(thread.mode).toBe('HUMAN'); // responder toma el control
    expect(thread.windowOpen).toBe(true);
    expect(thread.messages.map((m) => m.direction)).toEqual(['IN', 'OUT', 'OUT']);
    expect(thread.upcoming.length).toBeGreaterThan(0);
    expect((await dashboard.conversations(f.clinicId))[0].needsHuman).toBe(false);
    expect(await dashboard.pendingCount(f.clinicId)).toBe(0);
  });

  it('cancelar desde el panel avisa al paciente si escribió hace menos de 24 h y no pidió BAJA', async () => {
    const now = new Date(+BEFORE + 60_000);
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: convId } });
    const appt = await dashboard.createAppointment(f.clinicId, { phone: '+18095557000', name: null, serviceId: f.serviceId, professionalId: f.professionalId, date: MONDAY, time: '14:00' }, now);
    expect(await dashboard.cancel(f.clinicId, appt.id, now)).toMatchObject({ patientNotified: true });
    expect(sent.at(-1)).toMatchObject({ type: 'text', text: expect.stringContaining('fue cancelada por la clínica') as unknown });

    await prisma.patient.update({ where: { id: conv.patientId }, data: { optOutAt: now } });
    const again = await dashboard.createAppointment(f.clinicId, { phone: '+18095557000', name: null, serviceId: f.serviceId, professionalId: f.professionalId, date: MONDAY, time: '14:00' }, now);
    const count = sent.length;
    expect(await dashboard.cancel(f.clinicId, again.id, now)).toMatchObject({ patientNotified: false });
    expect(sent.length).toBe(count);
    await prisma.patient.update({ where: { id: conv.patientId }, data: { optOutAt: null } });
  });

  it('fuera de la ventana de 24 h no envía; otra clínica no ve ni toca la conversación', async () => {
    const late = new Date(+BEFORE + 25 * 3_600_000);
    const count = sent.length;
    expect(await errCode(dashboard.reply(f.clinicId, convId, 'Hola', late))).toBe('WINDOW');
    expect(sent.length).toBe(count);
    expect((await dashboard.conversation(f.clinicId, convId, late)).windowOpen).toBe(false);
    expect(await errCode(dashboard.conversation(other.clinicId, convId))).toBe('HTTP_404');
    expect(await errCode(dashboard.setMode(other.clinicId, convId, 'AGENT'))).toBe('HTTP_404');
    expect(await errCode(dashboard.reply(other.clinicId, convId, 'Hola', BEFORE))).toBe('HTTP_404');
  });
});

describe('panel: configuración', () => {
  it('crea y edita servicios y profesionales sin poder enlazar profesionales de otra clínica', async () => {
    const svc = await dashboard.saveService(f.clinicId, null, { name: 'Evaluación', durationMinutes: 30, priceText: 'RD$1,000', active: true, professionalIds: [f.professionalId] });
    await dashboard.saveService(f.clinicId, svc.id, { name: 'Evaluación inicial', durationMinutes: 30, priceText: null, active: true, professionalIds: [] });
    const cfg = await dashboard.config(f.clinicId);
    expect(cfg.services.find((s) => s.id === svc.id)).toMatchObject({ name: 'Evaluación inicial', priceText: null, professionalIds: [] });
    expect(await errCode(dashboard.saveService(f.clinicId, null, { name: 'X', durationMinutes: 30, priceText: null, active: true, professionalIds: [other.professionalId] }))).toBe('HTTP_404');
    expect(await errCode(dashboard.saveService(other.clinicId, svc.id, { name: 'X', durationMinutes: 30, priceText: null, active: true, professionalIds: [] }))).toBe('HTTP_404');

    const pro = await dashboard.saveProfessional(f.clinicId, null, { name: 'Dr. Nuevo', active: true, weeklyHours: [{ weekday: 6, start: '08:00', end: '12:00' }] });
    expect(await errCode(dashboard.saveProfessional(other.clinicId, pro.id, { name: 'X', active: false, weeklyHours: [] }))).toBe('HTTP_404');
    await dashboard.updateClinic(f.clinicId, { name: 'Clínica Editada', address: null, mapsUrl: null, faq: { pagos: 'Efectivo' } });
    expect((await dashboard.config(f.clinicId)).clinic).toMatchObject({ name: 'Clínica Editada', faq: { pagos: 'Efectivo' } });
  });

  it('los esquemas rechazan horarios al revés, URLs no https y FAQ vacías', () => {
    expect(schemas.professional.safeParse({ name: 'A', active: true, weeklyHours: [{ weekday: 1, start: '12:00', end: '08:00' }] }).success).toBe(false);
    expect(schemas.professional.safeParse({ name: 'A', active: true, weeklyHours: [{ weekday: 7, start: '08:00', end: '12:00' }] }).success).toBe(false);
    expect(schemas.clinic.safeParse({ name: 'C', mapsUrl: 'javascript:alert(1)', faq: {} }).success).toBe(false);
    expect(schemas.clinic.safeParse({ name: 'C', faq: { pagos: '' } }).success).toBe(false);
    expect(schemas.clinic.parse({ name: 'C', address: '  ', faq: {} })).toEqual({ name: 'C', address: null, mapsUrl: null, faq: {} });
  });
});

describe('panel: resultados', () => {
  it('tiempo de respuesta: mediana por mes desde el primer mensaje de cada turno del paciente', async () => {
    const c = await createTestClinic(prisma, 1);
    try {
      const { id: conversationId } = await prisma.conversation.create({ data: { clinicId: c.clinicId, patientId: c.patientIds[0] } });
      const msg = (direction: 'IN' | 'OUT', date: string, time: string, sec = 0) => ({
        conversationId, direction, type: 'text', body: 'x', createdAt: new Date(+at(date, time) + sec * 1000),
      });
      await prisma.message.createMany({
        data: [
          // Turno 1: dos mensajes seguidos del paciente; se cuenta desde el primero → 30 s.
          msg('IN', '2030-02-04', '10:00'), msg('IN', '2030-02-04', '10:00', 20), msg('OUT', '2030-02-04', '10:00', 30),
          // Turno 2: respuesta a los 10 s; turno 3: a los 600 s (la mediana de 10, 30 y 600 es 30).
          msg('IN', '2030-02-05', '10:00'), msg('OUT', '2030-02-05', '10:00', 10), msg('OUT', '2030-02-05', '10:00', 15),
          msg('IN', '2030-02-06', '10:00'), msg('OUT', '2030-02-06', '10:10'),
          // Sin respuesta todavía: no cuenta.
          msg('IN', '2030-02-07', '10:00'),
          // Recordatorio de enero sin mensaje del paciente: no es un turno.
          msg('OUT', '2030-01-20', '10:00'),
        ],
      });
      const { months } = await dashboard.results(c.clinicId, at('2030-02-15', '12:00'), 2);
      expect(months.map((m) => [m.month, m.responseSeconds])).toEqual([['2030-01', null], ['2030-02', 30]]);
    } finally {
      await deleteTestClinic(prisma, c.clinicId);
    }
  });

  it('cuenta por mes local: agente (y fuera de horario), confirmación, inasistencias y lista de espera', async () => {
    const c = await createTestClinic(prisma, 1);
    try {
      const base = { clinicId: c.clinicId, patientId: c.patientIds[0], professionalId: c.professionalId, serviceId: c.serviceId };
      const slot = (hhmm: string) => ({ startsAt: at('2030-02-04', hhmm), endsAt: at('2030-02-04', `${hhmm.slice(0, 2)}:59`) });
      await prisma.appointment.createMany({
        data: [
          // Pedida por el agente a las 22:00 del 31 de enero (hora local): cuenta en enero y fuera de horario.
          { ...base, ...slot('08:00'), source: 'WHATSAPP_AGENT', status: 'COMPLETED', confirmedAt: at('2030-02-03', '09:00'), createdAt: at('2030-01-31', '22:00') },
          { ...base, ...slot('09:00'), source: 'WHATSAPP_AGENT', status: 'NO_SHOW', createdAt: at('2030-02-01', '10:00') }, // viernes en horario
          { ...base, ...slot('10:00'), source: 'WAITLIST', status: 'COMPLETED', confirmedAt: at('2030-02-03', '09:00'), createdAt: at('2030-02-02', '10:00') },
          { ...base, ...slot('11:00'), source: 'STAFF', status: 'CANCELLED', createdAt: at('2030-02-02', '10:00') },
        ],
      });
      await dashboard.setBaseline(c.clinicId, 25);
      const { baselineNoShowRate, months } = await dashboard.results(c.clinicId, at('2030-02-15', '12:00'), 2);
      expect(baselineNoShowRate).toBe(25);
      expect(months).toEqual([
        { month: '2030-01', bookedByAgent: 1, bookedByAgentAfterHours: 1, appointments: 0, confirmed: 0, confirmationRate: null, completed: 0, noShows: 0, noShowRate: null, recoveredFromWaitlist: 0, responseSeconds: null },
        { month: '2030-02', bookedByAgent: 1, bookedByAgentAfterHours: 0, appointments: 3, confirmed: 2, confirmationRate: 66.7, completed: 2, noShows: 1, noShowRate: 33.3, recoveredFromWaitlist: 1, responseSeconds: null },
      ]);
    } finally {
      await deleteTestClinic(prisma, c.clinicId);
    }
  });
});
