// Integración contra Postgres real (requiere `pnpm db:up`). Crea su propia clínica y la borra al terminar.
import { existsSync } from 'node:fs';
import { PrismaService } from '../../prisma.service.js';
import { SchedulingError, SchedulingService } from './scheduling.service.js';

if (existsSync('../../.env')) process.loadEnvFile('../../.env');

const prisma = new PrismaService();
const scheduling = new SchedulingService(prisma);
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-04:00`); // hora de Santo Domingo
const MONDAY = '2030-01-07';

let clinicId: string;
let professionalId: string;
let serviceId: string;
let patientIds: string[];

const code = (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => (e instanceof SchedulingError ? e.code : String(e)));
const book = (patientId: string, startsAt: Date) =>
  scheduling.book(clinicId, { patientId, serviceId, professionalId, startsAt, source: 'STAFF' });

beforeAll(async () => {
  const clinic = await prisma.clinic.create({
    data: { name: 'Clínica de prueba', waPhoneNumberId: `test-${crypto.randomUUID()}`, waAccessToken: 'x' },
  });
  clinicId = clinic.id;
  const service = await prisma.service.create({ data: { clinicId, name: 'Limpieza', durationMinutes: 60 } });
  serviceId = service.id;
  const professional = await prisma.professional.create({
    data: {
      clinicId,
      name: 'Dra. Prueba',
      weeklyHours: [1, 2, 3, 4, 5].flatMap((weekday) => [
        { weekday, start: '08:00', end: '12:00' },
        { weekday, start: '14:00', end: '18:00' },
      ]),
      services: { create: { serviceId } },
    },
  });
  professionalId = professional.id;
  patientIds = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      prisma.patient.create({ data: { clinicId, phone: `+1809555${String(i).padStart(4, '0')}` } }).then((p) => p.id),
    ),
  );
});

afterAll(async () => {
  const where = { clinicId };
  await prisma.appointment.deleteMany({ where });
  await prisma.timeOff.deleteMany({ where });
  await prisma.patient.deleteMany({ where });
  await prisma.professionalService.deleteMany({ where: { serviceId } });
  await prisma.professional.deleteMany({ where });
  await prisma.service.deleteMany({ where });
  await prisma.clinic.delete({ where: { id: clinicId } });
  await prisma.$disconnect();
});

describe('SchedulingService (Postgres)', () => {
  it('10 reservas simultáneas al mismo hueco → solo 1 éxito', async () => {
    const results = await Promise.all(patientIds.map((id) => code(book(id, at(MONDAY, '09:00')))));
    expect(results.filter((r) => r === 'OK')).toHaveLength(1);
    expect(results.filter((r) => r === 'SLOT_TAKEN')).toHaveLength(9);
  });

  it('el conflicto devuelve alternativas libres', async () => {
    const err = await book(patientIds[1], at(MONDAY, '09:00')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SchedulingError);
    const alternatives = (err as SchedulingError).alternatives;
    expect(alternatives.length).toBeGreaterThan(0);
    expect(alternatives.map((s) => +s.startsAt)).not.toContain(+at(MONDAY, '09:00'));
  });

  it('findAvailableSlots excluye la cita ocupada y respeta las contiguas', async () => {
    const slots = await scheduling.findAvailableSlots(clinicId, { serviceId, dateFrom: MONDAY, dateTo: MONDAY });
    const starts = slots.map((s) => +s.startsAt);
    expect(slots).toHaveLength(6);
    expect(starts).toContain(+at(MONDAY, '08:00'));
    expect(starts).not.toContain(+at(MONDAY, '08:30'));
    expect(starts).not.toContain(+at(MONDAY, '09:00'));
    expect(starts).toContain(+at(MONDAY, '10:00'));
  });

  it('rechaza horarios fuera de jornada y en bloqueos', async () => {
    expect(await code(book(patientIds[2], at(MONDAY, '12:30')))).toBe('OUTSIDE_HOURS');
    expect(await code(book(patientIds[2], at('2030-01-06', '09:00')))).toBe('OUTSIDE_HOURS'); // domingo
    await prisma.timeOff.create({ data: { clinicId, professionalId, startsAt: at(MONDAY, '15:00'), endsAt: at(MONDAY, '16:00') } });
    expect(await code(book(patientIds[2], at(MONDAY, '14:30')))).toBe('OUTSIDE_HOURS');
    expect(await code(book(patientIds[2], new Date('2020-01-06T13:00Z')))).toBe('INVALID');
  });

  it('reprograma: choca con otra cita, luego se mueve y vuelve a BOOKED', async () => {
    const appt = await book(patientIds[3], at(MONDAY, '10:00'));
    await prisma.appointment.update({ where: { id: appt.id }, data: { status: 'CONFIRMED', confirmedAt: new Date() } });

    const moveTo = (hhmm: string) =>
      scheduling.reschedule(clinicId, { appointmentId: appt.id, newStartsAt: at(MONDAY, hhmm), patientId: patientIds[3] });
    expect(await code(moveTo('09:30'))).toBe('SLOT_TAKEN'); // se cruza con la de 09:00
    expect(await code(scheduling.reschedule(clinicId, { appointmentId: appt.id, newStartsAt: at(MONDAY, '11:00'), patientId: patientIds[4] }))).toBe('NOT_FOUND');

    const moved = await moveTo('10:30'); // se solapa con su propia posición anterior: permitido
    expect(+moved.startsAt).toBe(+at(MONDAY, '10:30'));
    expect(moved.status).toBe('BOOKED');
    expect(moved.confirmedAt).toBeNull();
  });

  it('cancela solo la cita propia y libera el hueco', async () => {
    const appt = await book(patientIds[5], at(MONDAY, '16:00'));
    expect(await code(scheduling.cancel(clinicId, { appointmentId: appt.id, patientId: patientIds[6] }))).toBe('NOT_FOUND');
    expect(await code(scheduling.cancel('otra-clinica', { appointmentId: appt.id }))).toBe('NOT_FOUND');

    const cancelled = await scheduling.cancel(clinicId, { appointmentId: appt.id, patientId: patientIds[5] });
    expect(cancelled.status).toBe('CANCELLED');
    expect(await code(scheduling.cancel(clinicId, { appointmentId: appt.id }))).toBe('NOT_FOUND'); // ya cancelada
    expect(await code(book(patientIds[6], at(MONDAY, '16:00')))).toBe('OK');
  });

  it('no mezcla clínicas', async () => {
    expect(await code(scheduling.findAvailableSlots('otra-clinica', { serviceId, dateFrom: MONDAY, dateTo: MONDAY }))).toBe('NOT_FOUND');
  });
});
