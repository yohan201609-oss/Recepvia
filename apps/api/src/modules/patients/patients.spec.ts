// Integración contra Postgres y Redis de docker-compose (`pnpm db:up`). Cola con nombre único, sin worker.
import { ForbiddenException, NotFoundException, type ExecutionContext } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { PrismaService } from '../../prisma.service.js';
import { at, createTestClinic, deleteTestClinic, MONDAY } from '../../testing/fixtures.js';
import { AdminGuard } from '../auth/staff.guard.js';
import type { InboundMessage } from '../channels/whatsapp/webhook.js';
import { SchedulingService, type AppointmentChange } from '../scheduling/scheduling.service.js';
import { DashboardController } from '../dashboard/dashboard.controller.js';
import { PatientsService } from './patients.service.js';

const prisma = new PrismaService();
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null });
const queue = new Queue<InboundMessage>(`inbound-test-${crypto.randomUUID()}`, { connection: redis });
const scheduling = new SchedulingService(prisma);
const changes: AppointmentChange[] = [];
scheduling.onChange(async (c) => void changes.push(c));
const patients = new PatientsService(prisma, scheduling, queue);

const NOW = at('2030-01-04', '10:00');
let f: Awaited<ReturnType<typeof createTestClinic>>;
let other: Awaited<ReturnType<typeof createTestClinic>>;

/** Paciente con datos en todas las tablas y en la cola. */
async function fill(patientId: string, phone: string, hhmm: string) {
  const { clinicId, serviceId, professionalId } = f;
  const appt = await scheduling.book(clinicId, { patientId, serviceId, professionalId, startsAt: at(MONDAY, hhmm), source: 'STAFF' }, NOW);
  await prisma.waitlistEntry.create({ data: { clinicId, patientId, serviceId } });
  const conversation = await prisma.conversation.create({ data: { clinicId, patientId, messages: { create: { direction: 'IN', type: 'text', body: `Hola, soy ${phone}` } } } });
  await prisma.proposal.create({ data: { clinicId, patientId, conversationId: conversation.id, kind: 'CANCEL', appointmentId: appt.id, expiresAt: NOW } });
  await queue.add('message', { phoneNumberId: f.clinic.waPhoneNumberId, waMessageId: phone, from: phone, timestamp: NOW.toISOString(), kind: 'text', text: 'Hola' });
  return appt;
}
const rows = async (patientId: string) => {
  const where = { patientId };
  return Promise.all([
    prisma.patient.count({ where: { id: patientId } }),
    prisma.appointment.count({ where }),
    prisma.waitlistEntry.count({ where }),
    prisma.conversation.count({ where }),
    prisma.message.count({ where: { conversation: where } }),
    prisma.proposal.count({ where }),
  ]);
};

beforeAll(async () => {
  f = await createTestClinic(prisma, 2);
  other = await createTestClinic(prisma);
});

afterAll(async () => {
  await queue.obliterate({ force: true });
  await queue.close();
  await redis.quit();
  await deleteTestClinic(prisma, f.clinicId);
  await deleteTestClinic(prisma, other.clinicId);
  await prisma.$disconnect();
});

describe('Datos de un paciente (Postgres + Redis)', () => {
  it('exporta y borra solo lo de ese paciente, y libera su cita futura', async () => {
    const [mine, neighbour] = f.patientIds;
    const appt = await fill(mine, '+18095550000', '09:00');
    await fill(neighbour, '+18095550001', '11:00');

    expect(await patients.findByPhone(f.clinicId, '809-555-0000')).toEqual({ id: mine });
    const data = await patients.export(f.clinicId, mine, NOW);
    expect(data.paciente.telefono).toBe('+18095550000');
    expect(data.citas).toEqual([expect.objectContaining({ fecha: `${MONDAY} 09:00`, servicio: 'Limpieza', estado: 'agendada' })]);
    expect(data.mensajes.map((m) => [m.de, m.texto])).toEqual([['paciente', 'Hola, soy +18095550000']]);
    expect([data.listaDeEspera, data.solicitudesPorWhatsApp].map((l) => l.length)).toEqual([1, 1]);
    expect(JSON.stringify(data)).not.toContain('+18095550001');

    // Otra clínica no lo ve ni lo borra, aunque sepa el id.
    await expect(patients.export(other.clinicId, mine)).rejects.toThrow(NotFoundException);
    await expect(patients.erase(other.clinicId, mine, 'u')).rejects.toThrow(NotFoundException);
    expect(await rows(mine)).toEqual([1, 1, 1, 1, 1, 1]);

    await patients.erase(f.clinicId, mine, 'u', NOW);
    expect(await rows(mine)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(changes.at(-1)).toMatchObject({ type: 'CANCELLED', appointment: { id: appt.id } }); // quita recordatorios y ofrece el hueco
    expect((await queue.getJobs(['waiting'])).map((j) => j.data.from)).toEqual(['+18095550001']);
    expect(await rows(neighbour)).toEqual([1, 1, 1, 1, 1, 1]);
    await expect(patients.erase(f.clinicId, mine, 'u')).rejects.toThrow(NotFoundException);
    await expect(patients.findByPhone(f.clinicId, '8095550000')).rejects.toThrow(NotFoundException);
  });

  it('AdminGuard solo deja pasar a administradores', () => {
    const as = (role?: string) => ({ switchToHttp: () => ({ getRequest: () => ({ staff: role && { role } }) }) }) as unknown as ExecutionContext;
    const guard = new AdminGuard();
    expect(guard.canActivate(as('ADMIN'))).toBe(true);
    expect(() => guard.canActivate(as('STAFF'))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(as())).toThrow(ForbiddenException);
    const { findPatient, exportPatient, erasePatient } = DashboardController.prototype;
    for (const route of [findPatient, exportPatient, erasePatient]) expect(Reflect.getMetadata('__guards__', route)).toEqual([AdminGuard]);
  });
});
