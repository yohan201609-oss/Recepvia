// Integración HTTP contra Postgres: login, guard de sesión, vencimiento y logout.
import { type INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaModule, PrismaService } from '../../prisma.service.js';
import { createTestClinic, deleteTestClinic } from '../../testing/fixtures.js';
import { AuthModule } from './auth.module.js';
import { hashPassword, verifyPassword } from './password.js';

const PASSWORD = 'clave-de-prueba-123';
let app: INestApplication;
let prisma: PrismaService;
let base: string;
let clinicId: string;
let email: string;

const post = (path: string, body?: unknown, token?: string) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const me = (token?: string) => fetch(`${base}/auth/me`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
const login = async () => ((await (await post('/auth/login', { email, password: PASSWORD })).json()) as { token: string }).token;

beforeAll(async () => {
  const mod = await Test.createTestingModule({ imports: [PrismaModule, AuthModule] }).compile();
  app = mod.createNestApplication();
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  await app.listen(0);
  base = await app.getUrl();
  prisma = app.get(PrismaService);
  ({ clinicId } = await createTestClinic(prisma));
  email = `staff-${crypto.randomUUID()}@prueba.test`;
  await prisma.staffUser.create({ data: { clinicId, email, passwordHash: await hashPassword(PASSWORD), role: 'ADMIN' } });
});

afterAll(async () => {
  await deleteTestClinic(prisma, clinicId);
  await app.close();
});

describe('auth del panel', () => {
  it('guarda la contraseña con scrypt y la verifica', async () => {
    const stored = await hashPassword('secreta');
    expect(stored).toMatch(/^scrypt\$/);
    expect(stored).not.toContain('secreta');
    expect(await verifyPassword('secreta', stored)).toBe(true);
    expect(await verifyPassword('otra', stored)).toBe(false);
  });

  it('rechaza credenciales malas con el mismo 401 y valida el cuerpo', async () => {
    expect((await post('/auth/login', { email, password: 'mala' })).status).toBe(401);
    expect((await post('/auth/login', { email: 'nadie@prueba.test', password: PASSWORD })).status).toBe(401);
    expect((await post('/auth/login', { email: 'no-es-email', password: PASSWORD })).status).toBe(400);
  });

  it('con sesión válida devuelve la clínica del usuario; sin ella, 401', async () => {
    const token = await login();
    const res = await me(token);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ clinicId, email, role: 'ADMIN', timezone: 'America/Santo_Domingo', today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect((await me()).status).toBe(401);
    expect((await me('token-inventado')).status).toBe(401);
    // El email no distingue mayúsculas.
    expect((await post('/auth/login', { email: email.toUpperCase(), password: PASSWORD })).status).toBe(200);
  });

  it('no guarda el token en claro y una sesión vencida no sirve', async () => {
    const token = await login();
    expect(await prisma.session.count({ where: { id: token } })).toBe(0);
    await prisma.session.updateMany({ where: { staffUser: { email } }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await me(token)).status).toBe(401);
  });

  it('logout invalida el token', async () => {
    const token = await login();
    expect((await post('/auth/logout', undefined, token)).status).toBe(204);
    expect((await me(token)).status).toBe(401);
  });
});
