// Alta de una clínica piloto y su primer usuario ADMIN:
//   $env:WA_ACCESS_TOKEN = '<token de Meta>'; pnpm clinic:create "<nombre>" <phone_number_id> <email del admin>
// El token va por variable de entorno (no por argumento, que queda en el historial) y se guarda cifrado.
// Servicios, profesionales, horarios y FAQ se configuran después desde el panel.
import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { z } from 'zod';
import { encrypt } from '../src/common/crypto.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

const args = z
  .tuple([z.string().trim().min(2).max(120), z.string().regex(/^\d{5,30}$/, 'phone_number_id son solo dígitos'), z.email().transform((e) => e.toLowerCase())])
  .safeParse(process.argv.slice(2).filter((a) => a !== '--'));
const token = process.env.WA_ACCESS_TOKEN?.trim();
if (!args.success || !token) {
  console.error(args.success ? 'Falta WA_ACCESS_TOKEN en el entorno.' : z.prettifyError(args.error));
  console.error('Uso: $env:WA_ACCESS_TOKEN = "<token>"; pnpm clinic:create "<nombre>" <phone_number_id> <email del admin>');
  process.exit(1);
}
const [name, waPhoneNumberId, email] = args.data;

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
try {
  if (await prisma.clinic.findUnique({ where: { waPhoneNumberId } })) throw new Error(`Ya hay una clínica con el phone_number_id ${waPhoneNumberId}.`);
  if (await prisma.staffUser.findUnique({ where: { email } })) throw new Error(`Ya existe un usuario con el email ${email}.`);
  const password = randomBytes(12).toString('base64url');
  const passwordHash = await hashPassword(password);
  const clinic = await prisma.clinic.create({
    data: { name, waPhoneNumberId, waAccessToken: encrypt(token), staff: { create: { email, passwordHash, role: 'ADMIN' } } },
  });
  console.log(`Clínica creada: ${clinic.name} (${clinic.id})`);
  console.log(`Admin: ${email}`);
  console.log(`Contraseña (guárdala, no se vuelve a mostrar): ${password}`);
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
