// Datos de demostración: 1 clínica, 2 profesionales, 4 servicios, horarios.
import { existsSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

if (existsSync('../../.env')) process.loadEnvFile('../../.env');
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

async function main() {
  if (await prisma.clinic.findUnique({ where: { waPhoneNumberId: DEMO_WA_PHONE_ID } })) {
    console.log('Seed ya aplicado; nada que hacer.');
    return;
  }

  const clinic = await prisma.clinic.create({
    data: {
      name: 'Clínica Dental Demo',
      waPhoneNumberId: DEMO_WA_PHONE_ID,
      waAccessToken: 'demo-token', // ponytail: texto plano solo en seed; cifrar al implementar el canal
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

  console.log(`Seed listo: ${clinic.name} (${clinic.id})`);
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
