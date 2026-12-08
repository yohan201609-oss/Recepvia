// Integración contra Postgres (requiere `pnpm db:up`): propuestas, confirmación idempotente, conflicto y vencimiento.
import { PrismaService } from '../../prisma.service.js';
import { at, createTestClinic, deleteTestClinic, MONDAY } from '../../testing/fixtures.js';
import { SchedulingError, SchedulingService } from '../scheduling/scheduling.service.js';
import { PROPOSAL_TTL_MINUTES, ProposalsService } from './proposals.service.js';

const prisma = new PrismaService();
const scheduling = new SchedulingService(prisma);
const proposals = new ProposalsService(prisma, scheduling);

const NOW = at('2030-01-04', '10:00'); // viernes
let f: Awaited<ReturnType<typeof createTestClinic>>;
let owners: { conversationId: string; patientId: string }[];
const code = (p: Promise<unknown>) => p.then(() => 'OK', (e: unknown) => (e instanceof SchedulingError ? e.code : String(e)));
const proposeAt = (i: number, hhmm: string, day = MONDAY) =>
  proposals.proposeBooking(f.clinicId, { ...owners[i], serviceId: f.serviceId, professionalId: f.professionalId, startsAt: at(day, hhmm) }, NOW);
const status = async (id: string) => (await prisma.proposal.findUniqueOrThrow({ where: { id } })).status;

beforeAll(async () => {
  f = await createTestClinic(prisma, 2);
  owners = await Promise.all(
    f.patientIds.map(async (patientId) => ({
      patientId,
      conversationId: (await prisma.conversation.create({ data: { clinicId: f.clinicId, patientId } })).id,
    })),
  );
});

afterAll(async () => {
  await deleteTestClinic(prisma, f.clinicId);
  await prisma.$disconnect();
});

describe('ProposalsService (Postgres)', () => {
  it('no acepta horarios inventados ni conversaciones ajenas', async () => {
    expect(await code(proposeAt(0, '12:30'))).toBe('OUTSIDE_HOURS'); // almuerzo
    expect(await code(proposeAt(0, '09:00', '2030-01-06'))).toBe('OUTSIDE_HOURS'); // domingo
    expect(
      await code(proposals.proposeBooking(f.clinicId, { conversationId: owners[1].conversationId, patientId: owners[0].patientId, serviceId: f.serviceId, professionalId: f.professionalId, startsAt: at(MONDAY, '09:00') }, NOW)),
    ).toBe('NOT_FOUND');
    expect(await prisma.proposal.count({ where: { clinicId: f.clinicId } })).toBe(0);
  });

  it('confirmar crea la cita una sola vez aunque se pulse dos veces', async () => {
    const p = await proposeAt(0, '08:00');
    expect(p).toMatchObject({ kind: 'BOOK', serviceName: 'Limpieza', professionalName: 'Dra. Prueba', startsAt: at(MONDAY, '08:00') });
    expect(+p.expiresAt).toBe(+NOW + PROPOSAL_TTL_MINUTES * 60_000);

    const first = await proposals.confirm(f.clinicId, { proposalId: p.id, patientId: owners[0].patientId }, NOW);
    if (first.outcome !== 'DONE') throw new Error(first.outcome);
    expect(first.appointment.source).toBe('WHATSAPP_AGENT');
    const [second, third] = await Promise.all([
      proposals.confirm(f.clinicId, { proposalId: p.id, patientId: owners[0].patientId }, NOW),
      proposals.confirm(f.clinicId, { proposalId: p.id, patientId: owners[0].patientId }, NOW),
    ]);
    expect([second.outcome, third.outcome]).toEqual(['ALREADY_DONE', 'ALREADY_DONE']);
    expect(await prisma.appointment.count({ where: { clinicId: f.clinicId, startsAt: at(MONDAY, '08:00') } })).toBe(1);
  });

  it('dos pulsaciones simultáneas de una propuesta pendiente → una sola cita', async () => {
    const p = await proposeAt(0, '15:00');
    const results = await Promise.all([1, 2, 3].map(() => proposals.confirm(f.clinicId, { proposalId: p.id, patientId: owners[0].patientId }, NOW)));
    expect(results.filter((r) => r.outcome === 'DONE')).toHaveLength(1);
    expect(await prisma.appointment.count({ where: { clinicId: f.clinicId, startsAt: at(MONDAY, '15:00') } })).toBe(1);
  });

  it('otro paciente no puede confirmar la propuesta', async () => {
    const p = await proposeAt(0, '16:00');
    expect((await proposals.confirm(f.clinicId, { proposalId: p.id, patientId: owners[1].patientId }, NOW)).outcome).toBe('NOT_ACTIVE');
    expect(await status(p.id)).toBe('PENDING');
  });

  it('si el horario se ocupa antes de confirmar: FAILED y nuevas propuestas con alternativas', async () => {
    const p = await proposeAt(0, '10:00');
    await scheduling.book(f.clinicId, { patientId: owners[1].patientId, serviceId: f.serviceId, professionalId: f.professionalId, startsAt: at(MONDAY, '10:00'), source: 'STAFF' }, NOW);

    const r = await proposals.confirm(f.clinicId, { proposalId: p.id, patientId: owners[0].patientId }, NOW);
    if (r.outcome !== 'SLOT_TAKEN') throw new Error(r.outcome);
    expect(await status(p.id)).toBe('FAILED');
    expect(r.alternatives.length).toBeGreaterThan(0);
    expect(r.alternatives.map((a) => +a.startsAt)).not.toContain(+at(MONDAY, '10:00'));

    // Elegir una alternativa la agenda y deja sin efecto las demás.
    const [pick, other] = r.alternatives;
    expect((await proposals.confirm(f.clinicId, { proposalId: pick.id, patientId: owners[0].patientId }, NOW)).outcome).toBe('DONE');
    expect(await status(other.id)).toBe('SUPERSEDED');
    expect((await proposals.confirm(f.clinicId, { proposalId: other.id, patientId: owners[0].patientId }, NOW)).outcome).toBe('NOT_ACTIVE');
  });

  it('una propuesta vencida no reserva y ofrece horarios frescos', async () => {
    const p = await proposeAt(1, '17:00');
    const later = new Date(+NOW + (PROPOSAL_TTL_MINUTES + 1) * 60_000);
    const r = await proposals.confirm(f.clinicId, { proposalId: p.id, patientId: owners[1].patientId }, later);
    if (r.outcome !== 'EXPIRED') throw new Error(r.outcome);
    expect(await status(p.id)).toBe('EXPIRED');
    expect(r.alternatives.length).toBeGreaterThan(0);
    expect(await prisma.appointment.count({ where: { clinicId: f.clinicId, startsAt: at(MONDAY, '17:00') } })).toBe(0);
  });

  it('una propuesta nueva reemplaza la anterior; "Cambiar" la descarta', async () => {
    const a = await proposeAt(1, '08:00', '2030-01-08');
    const b = await proposeAt(1, '09:00', '2030-01-08');
    expect(await status(a.id)).toBe('SUPERSEDED');
    expect(await proposals.reject(f.clinicId, { proposalId: b.id, patientId: owners[1].patientId }, NOW)).toEqual({ rejected: true, kind: 'BOOK' });
    expect((await proposals.confirm(f.clinicId, { proposalId: b.id, patientId: owners[1].patientId }, NOW)).outcome).toBe('NOT_ACTIVE');
  });

  it('reprogramar y cancelar también esperan confirmación', async () => {
    const appt = await scheduling.book(f.clinicId, { patientId: owners[1].patientId, serviceId: f.serviceId, professionalId: f.professionalId, startsAt: at('2030-01-09', '08:00'), source: 'STAFF' }, NOW);
    const move = await proposals.proposeReschedule(f.clinicId, { ...owners[1], appointmentId: appt.id, newStartsAt: at('2030-01-09', '08:30') }, NOW);
    expect(move).toMatchObject({ kind: 'RESCHEDULE', previousStartsAt: at('2030-01-09', '08:00'), startsAt: at('2030-01-09', '08:30') });
    expect(+(await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } })).startsAt).toBe(+at('2030-01-09', '08:00'));
    expect((await proposals.confirm(f.clinicId, { proposalId: move.id, patientId: owners[1].patientId }, NOW)).outcome).toBe('DONE');
    expect(+(await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } })).startsAt).toBe(+at('2030-01-09', '08:30'));

    expect(await code(proposals.proposeCancel(f.clinicId, { ...owners[0], appointmentId: appt.id }, NOW))).toBe('NOT_FOUND'); // cita ajena
    const cancel = await proposals.proposeCancel(f.clinicId, { ...owners[1], appointmentId: appt.id }, NOW);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } })).status).toBe('BOOKED');
    expect((await proposals.confirm(f.clinicId, { proposalId: cancel.id, patientId: owners[1].patientId }, NOW)).outcome).toBe('DONE');
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appt.id } })).status).toBe('CANCELLED');
  });
});
