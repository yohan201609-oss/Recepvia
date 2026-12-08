// Integración contra Postgres real (requiere `pnpm db:up`). Crea su propia clínica y la borra al terminar.
import { PrismaService } from '../../prisma.service.js';
import { at, createTestClinic, deleteTestClinic, MONDAY } from '../../testing/fixtures.js';
import { SchedulingError, SchedulingService } from './scheduling.service.js';

const prisma = new PrismaService();
const scheduling = new SchedulingService(prisma);

let clinicId: string;
let professionalId: string;
let serviceId: string;
let patientIds: string[];

const code = (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => (e instanceof SchedulingError ? e.code : String(e)));
const book = (patientId: string, startsAt: Date) =>
  scheduling.book(clinicId, { patientId, serviceId, professionalId, startsAt, source: 'STAFF' });

beforeAll(async () => {
  ({ clinicId, professionalId, serviceId, patientIds } = await createTestClinic(prisma, 11));
});

afterAll(async () => {
  await deleteTestClinic(prisma, clinicId);
  await prisma.$disconnect();
});

describe('SchedulingService (Postgres)', () => {
  it('10 reservas simultáneas al mismo hueco → solo 1 éxito', async () => {
    // Pacientes 0–9; el 10 queda fuera para que listUpcoming no dependa de quién gana la carrera.
    const results = await Promise.all(patientIds.slice(0, 10).map((id) => code(book(id, at(MONDAY, '09:00')))));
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

  it('checkAvailable valida sin escribir y excluye la propia cita al reprogramar', async () => {
    const appt = await book(patientIds[10], at(MONDAY, '17:00'));
    const check = (hhmm: string, excludeAppointmentId?: string) =>
      code(scheduling.checkAvailable(clinicId, { serviceId, professionalId, startsAt: at(MONDAY, hhmm), excludeAppointmentId }));
    expect(await check('17:00')).toBe('SLOT_TAKEN');
    expect(await check('16:30')).toBe('SLOT_TAKEN'); // se cruza con la de las 17:00
    expect(await check('16:30', appt.id)).toBe('SLOT_TAKEN'); // sigue chocando con la de las 16:00
    expect(await check('17:00', appt.id)).toBe('OK');
    expect(await check('12:30')).toBe('OUTSIDE_HOURS');
    const before = await prisma.appointment.count({ where: { clinicId } });
    await scheduling.checkAvailable(clinicId, { serviceId, professionalId, startsAt: at('2030-01-08', '08:00') });
    expect(await prisma.appointment.count({ where: { clinicId } })).toBe(before);
  });

  it('listUpcoming devuelve solo las citas activas futuras del paciente', async () => {
    const upcoming = await scheduling.listUpcoming(clinicId, patientIds[10], at(MONDAY, '07:00'));
    expect(upcoming.map((a) => [+a.startsAt, a.service.name])).toEqual([[+at(MONDAY, '17:00'), 'Limpieza']]);
    expect(await scheduling.listUpcoming(clinicId, patientIds[10], at(MONDAY, '18:00'))).toEqual([]);
    expect(await scheduling.listUpcoming('otra-clinica', patientIds[10], at(MONDAY, '07:00'))).toEqual([]);
  });

  it('no mezcla clínicas', async () => {
    expect(await code(scheduling.findAvailableSlots('otra-clinica', { serviceId, dateFrom: MONDAY, dateTo: MONDAY }))).toBe('NOT_FOUND');
  });
});
