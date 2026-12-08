// Integración contra Postgres: eventos de cambios de cita, lista de espera e inasistencias.
import { PrismaService } from '../../prisma.service.js';
import { at, createTestClinic, deleteTestClinic, MONDAY } from '../../testing/fixtures.js';
import { SchedulingService, type AppointmentChange } from './scheduling.service.js';

const prisma = new PrismaService();
const scheduling = new SchedulingService(prisma);
const changes: AppointmentChange[] = [];
scheduling.onChange(async (c) => {
  changes.push(c);
});
const NOW = at('2030-01-04', '10:00');
let f: Awaited<ReturnType<typeof createTestClinic>>;

beforeAll(async () => {
  f = await createTestClinic(prisma, 4);
});

afterAll(async () => {
  await deleteTestClinic(prisma, f.clinicId);
  await prisma.$disconnect();
});

describe('SchedulingService fase 4 (Postgres)', () => {
  it('emite BOOKED, RESCHEDULED (con el horario liberado) y CANCELLED; un suscriptor que falla no deshace el cambio', async () => {
    const failing = new SchedulingService(prisma);
    failing.onChange(async () => {
      throw new Error('Redis caído');
    });
    const appt = await failing.book(f.clinicId, { patientId: f.patientIds[0], serviceId: f.serviceId, professionalId: f.professionalId, startsAt: at(MONDAY, '08:00'), source: 'STAFF' }, NOW);
    expect(appt.status).toBe('BOOKED');

    await scheduling.reschedule(f.clinicId, { appointmentId: appt.id, newStartsAt: at(MONDAY, '09:00') }, NOW);
    await scheduling.cancel(f.clinicId, { appointmentId: appt.id }, NOW);
    expect(changes.map((c) => c.type)).toEqual(['RESCHEDULED', 'CANCELLED']);
    expect(changes[0].previous).toEqual({ startsAt: at(MONDAY, '08:00'), endsAt: at(MONDAY, '09:00') });
    expect(+changes[0].appointment.startsAt).toBe(+at(MONDAY, '09:00'));
    expect(changes[1].now).toBe(NOW);
  });

  it('lista de espera: candidatos por servicio, preferencia, orden de llegada y sin opt-out', async () => {
    const [a, b, c, d] = f.patientIds;
    await scheduling.joinWaitlist(f.clinicId, { patientId: a, serviceId: f.serviceId });
    await scheduling.joinWaitlist(f.clinicId, { patientId: b, serviceId: f.serviceId, preferredFrom: at('2030-01-08', '00:00'), preferredTo: at('2030-01-09', '23:59') });
    await scheduling.joinWaitlist(f.clinicId, { patientId: c, serviceId: f.serviceId });
    await scheduling.joinWaitlist(f.clinicId, { patientId: d, serviceId: f.serviceId });
    await prisma.patient.update({ where: { id: d }, data: { optOutAt: NOW } });
    // Volver a anotarse no duplica.
    await scheduling.joinWaitlist(f.clinicId, { patientId: a, serviceId: f.serviceId });
    expect(await prisma.waitlistEntry.count({ where: { clinicId: f.clinicId, patientId: a } })).toBe(1);

    const ids = async (startsAt: Date, excludePatientId?: string) =>
      (await scheduling.waitlistCandidates(f.clinicId, { serviceId: f.serviceId, startsAt, excludePatientId, limit: 5 })).map((e) => e.patientId);
    expect(await ids(at(MONDAY, '09:00'))).toEqual([a, c]); // b prefiere 8–9 de enero; d hizo BAJA
    expect(await ids(at('2030-01-08', '09:00'))).toEqual([a, b, c]);
    expect(await ids(at('2030-01-08', '09:00'), a)).toEqual([b, c]);
    expect(await scheduling.waitlistCandidates('otra-clinica', { serviceId: f.serviceId, startsAt: at(MONDAY, '09:00'), limit: 5 })).toEqual([]);
  });

  it('inasistencias: solo citas activas ya terminadas pasan a NO_SHOW; vence la lista de espera pasada', async () => {
    const book = (i: number, hhmm: string) =>
      scheduling.book(f.clinicId, { patientId: f.patientIds[i], serviceId: f.serviceId, professionalId: f.professionalId, startsAt: at('2030-01-07', hhmm), source: 'STAFF' }, NOW);
    const done = await book(0, '08:00');
    const confirmed = await book(1, '10:00');
    await prisma.appointment.update({ where: { id: confirmed.id }, data: { status: 'CONFIRMED' } });
    const later = await book(2, '17:00');
    const cancelled = await book(3, '14:00');
    await scheduling.cancel(f.clinicId, { appointmentId: cancelled.id }, NOW);

    const afternoon = at('2030-01-07', '16:30'); // la de 17:00 aún no termina (en producción corre a las 9:00 p. m.)
    expect(await scheduling.markNoShows(f.clinicId, afternoon)).toBe(2);
    const status = async (id: string) => (await prisma.appointment.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(done.id)).toBe('NO_SHOW');
    expect(await status(confirmed.id)).toBe('NO_SHOW');
    expect(await status(later.id)).toBe('BOOKED');
    expect(await status(cancelled.id)).toBe('CANCELLED');
    expect(await scheduling.markNoShows(f.clinicId, afternoon)).toBe(0); // repetir es inocuo

    const entry = () => prisma.waitlistEntry.findFirstOrThrow({ where: { clinicId: f.clinicId, patientId: f.patientIds[1] } });
    expect((await entry()).status).toBe('WAITING'); // prefiere hasta el 9 de enero
    await scheduling.markNoShows(f.clinicId, at('2030-01-10', '21:00'));
    expect((await entry()).status).toBe('EXPIRED');
    expect(await status(later.id)).toBe('NO_SHOW'); // días anteriores sin marcar también se recogen
  });
});
