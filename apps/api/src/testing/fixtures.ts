// Solo para tests de integración (excluido del build). Crea una clínica aislada contra el Postgres de docker-compose.
import '../env.js';
import { encrypt } from '../common/crypto.js';
import { PrismaService } from '../prisma.service.js';

/** Hora local de Santo Domingo (UTC-4) → Date. */
export const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-04:00`);
export const MONDAY = '2030-01-07';

export async function createTestClinic(prisma: PrismaService, patients = 1) {
  const clinic = await prisma.clinic.create({
    data: { name: 'Clínica de prueba', waPhoneNumberId: `test-${crypto.randomUUID()}`, waAccessToken: encrypt('token-de-prueba') },
  });
  const service = await prisma.service.create({ data: { clinicId: clinic.id, name: 'Limpieza', durationMinutes: 60 } });
  const professional = await prisma.professional.create({
    data: {
      clinicId: clinic.id,
      name: 'Dra. Prueba',
      weeklyHours: [1, 2, 3, 4, 5].flatMap((weekday) => [
        { weekday, start: '08:00', end: '12:00' },
        { weekday, start: '14:00', end: '18:00' },
      ]),
      services: { create: { serviceId: service.id } },
    },
  });
  const patientIds = await Promise.all(
    Array.from({ length: patients }, (_, i) =>
      prisma.patient.create({ data: { clinicId: clinic.id, phone: `+1809555${String(i).padStart(4, '0')}` } }).then((p) => p.id),
    ),
  );
  return { clinic, clinicId: clinic.id, serviceId: service.id, professionalId: professional.id, patientIds };
}

export async function deleteTestClinic(prisma: PrismaService, clinicId: string) {
  const where = { clinicId };
  await prisma.session.deleteMany({ where });
  await prisma.staffUser.deleteMany({ where });
  await prisma.usageLog.deleteMany({ where });
  await prisma.proposal.deleteMany({ where });
  await prisma.message.deleteMany({ where: { conversation: where } });
  await prisma.conversation.deleteMany({ where });
  await prisma.messageCostLog.deleteMany({ where });
  await prisma.appointment.deleteMany({ where });
  await prisma.waitlistEntry.deleteMany({ where });
  await prisma.timeOff.deleteMany({ where });
  await prisma.patient.deleteMany({ where });
  await prisma.professionalService.deleteMany({ where: { service: where } });
  await prisma.professional.deleteMany({ where });
  await prisma.service.deleteMany({ where });
  await prisma.clinic.delete({ where: { id: clinicId } });
}
