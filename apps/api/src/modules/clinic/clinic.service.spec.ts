// Integración contra Postgres (requiere `pnpm db:up`).
import { PrismaService } from '../../prisma.service.js';
import { createTestClinic, deleteTestClinic } from '../../testing/fixtures.js';
import { ClinicService } from './clinic.service.js';

const prisma = new PrismaService();
const clinic = new ClinicService(prisma);
let f: Awaited<ReturnType<typeof createTestClinic>>;

beforeAll(async () => {
  f = await createTestClinic(prisma, 0);
  await prisma.clinic.update({ where: { id: f.clinicId }, data: { address: 'Calle 1', faq: { horario: 'L-V 8-6', raro: 3 } } });
  await prisma.service.create({ data: { clinicId: f.clinicId, name: 'Inactivo', durationMinutes: 30, active: false } });
});

afterAll(async () => {
  await deleteTestClinic(prisma, f.clinicId);
  await prisma.$disconnect();
});

describe('ClinicService (Postgres)', () => {
  it('información pública con FAQ solo de textos', async () => {
    expect(await clinic.getInfo(f.clinicId)).toMatchObject({ address: 'Calle 1', timezone: 'America/Santo_Domingo', faq: { horario: 'L-V 8-6' } });
  });

  it('servicios activos con precio publicado y profesionales', async () => {
    const services = await clinic.listServices(f.clinicId);
    expect(services).toEqual([
      { id: f.serviceId, name: 'Limpieza', durationMinutes: 60, price: null, professionals: [{ id: f.professionalId, name: 'Dra. Prueba' }] },
    ]);
    expect(await clinic.listServices('otra-clinica')).toEqual([]);
  });
});
