// Datos de demostración: 1 clínica, 2 profesionales, 4 servicios, horarios.
import '../src/env.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { encrypt } from '../src/common/crypto.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const DEMO_WA_PHONE_ID = 'demo-phone-number-id';

// weekday: 0 = domingo … 6 = sábado. Almuerzo de 12:00 a 14:00 entre semana.
const weekdays = [1, 2, 3, 4, 5].flatMap((weekday) => [
  { weekday, start: '08:00', end: '12:00' },
  { weekday, start: '14:00', end: '18:00' },
]);
const saturdayMorning = { weekday: 6, start: '08:00', end: '12:00' };

// Usuario del panel solo para desarrollo. En producción se crean con contraseñas propias.
const DEMO_STAFF_EMAIL = process.env.SEED_STAFF_EMAIL ?? 'admin@demo.recepvia.test';
const DEMO_STAFF_PASSWORD = process.env.SEED_STAFF_PASSWORD ?? 'demo-recepvia-2030';

async function main() {
  const existing = await prisma.clinic.findUnique({ where: { waPhoneNumberId: DEMO_WA_PHONE_ID } });
  const clinic = existing ?? (await createClinic());
  if (!(await prisma.staffUser.findUnique({ where: { email: DEMO_STAFF_EMAIL } }))) {
    await prisma.staffUser.create({
      data: { clinicId: clinic.id, email: DEMO_STAFF_EMAIL, passwordHash: await hashPassword(DEMO_STAFF_PASSWORD), role: 'ADMIN' },
    });
    console.log(`Usuario del panel creado: ${DEMO_STAFF_EMAIL}`);
  }
  console.log(existing ? 'Clínica demo ya existía.' : `Seed listo: ${clinic.name} (${clinic.id})`);
}

async function createClinic() {
  const clinic = await prisma.clinic.create({
    data: {
      name: 'Clínica Dental Demo',
      waPhoneNumberId: DEMO_WA_PHONE_ID,
      waAccessToken: encrypt(process.env.WA_DEMO_ACCESS_TOKEN ?? 'demo-token'),
      address: 'Av. Winston Churchill 100, Santo Domingo',
      mapsUrl: 'https://maps.google.com/?q=Santo+Domingo',
      faq: {
        horario: 'Lunes a viernes de 8:00 a. m. a 12:00 m. y de 2:00 a 6:00 p. m. Sábados de 8:00 a. m. a 12:00 m.',
        ubicacion: 'Av. Winston Churchill 100, Santo Domingo.',
        pagos: 'Efectivo, tarjeta y transferencia.',
        seguros: 'Aceptamos los principales seguros; confirma tu cobertura con recepción.',
      },
    },
  });

  const [evaluacion, limpieza, blanqueamiento, extraccion] = await Promise.all(
    [
      { name: 'Evaluación', durationMinutes: 30, priceText: 'RD$1,000' },
      { name: 'Limpieza dental', durationMinutes: 45, priceText: 'Desde RD$2,000' },
      { name: 'Blanqueamiento', durationMinutes: 60, priceText: 'Desde RD$8,000' },
      { name: 'Extracción simple', durationMinutes: 45, priceText: 'Desde RD$2,500' },
    ].map((data) => prisma.service.create({ data: { ...data, clinicId: clinic.id } })),
  );

  await prisma.professional.create({
    data: {
      clinicId: clinic.id,
      name: 'Dra. Ana Pérez',
      weeklyHours: [...weekdays, saturdayMorning],
      services: {
        create: [evaluacion, limpieza, blanqueamiento, extraccion].map((s) => ({ serviceId: s.id })),
      },
    },
  });

  await prisma.professional.create({
    data: {
      clinicId: clinic.id,
      name: 'Dr. Luis Gómez',
      weeklyHours: weekdays,
      services: {
        create: [evaluacion, limpieza, extraccion].map((s) => ({ serviceId: s.id })),
      },
    },
  });

  return clinic;
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
