// Alta de un usuario del panel: pnpm staff:create <email> [ADMIN|STAFF] [clinicId]
// La contraseña sale de STAFF_PASSWORD o se genera y se muestra una sola vez (no se guarda en claro).
import '../src/env.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { z } from 'zod';
import { generatePassword } from '../src/modules/auth/auth.service.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

const args = z
  .tuple([z.email().transform((e) => e.toLowerCase()), z.enum(['ADMIN', 'STAFF']).default('STAFF'), z.string().optional()])
  .safeParse(process.argv.slice(2).filter((a) => a !== '--'));
if (!args.success) {
  console.error('Uso: pnpm staff:create <email> [ADMIN|STAFF] [clinicId]');
  process.exit(1);
}
const [email, role, clinicId] = args.data;

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
try {
  const clinics = await prisma.clinic.findMany({ where: clinicId ? { id: clinicId } : {}, select: { id: true, name: true } });
  if (clinics.length !== 1) {
    console.error(clinics.length ? 'Hay varias clínicas; indica el clinicId:' : 'Clínica no encontrada.');
    for (const c of clinics) console.error(`  ${c.id}  ${c.name}`);
    process.exit(1);
  }
  const [clinic] = clinics;
  if (await prisma.staffUser.findUnique({ where: { email } })) {
    console.error(`Ya existe un usuario con el email ${email}.`);
    process.exit(1);
  }
  const password = process.env.STAFF_PASSWORD || generatePassword();
  await prisma.staffUser.create({ data: { clinicId: clinic.id, email, role, passwordHash: await hashPassword(password) } });
  console.log(`Usuario ${role} creado en ${clinic.name}: ${email}`);
  if (!process.env.STAFF_PASSWORD) console.log(`Contraseña (guárdala, no se vuelve a mostrar): ${password}`);
} finally {
  await prisma.$disconnect();
}
