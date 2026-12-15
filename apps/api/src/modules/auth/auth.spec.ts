// Integración HTTP contra Postgres: login, guard de sesión, vencimiento y logout.
import { type INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaModule, PrismaService } from '../../prisma.service.js';
import { createTestClinic, deleteTestClinic } from '../../testing/fixtures.js';
import { DashboardController } from '../dashboard/dashboard.controller.js';
import { AuthModule } from './auth.module.js';
import { AuthService, LOCK_MS, MAX_FAILURES, type StaffPrincipal } from './auth.service.js';
import { hashPassword, verifyPassword } from './password.js';
import { AdminGuard } from './staff.guard.js';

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

  it('bloquea una cuenta tras 5 fallos durante 15 minutos, exista o no', async () => {
    const nadie = `nadie-${crypto.randomUUID()}@prueba.test`;
    for (let i = 0; i < MAX_FAILURES; i++) expect((await post('/auth/login', { email: nadie, password: 'mala' })).status).toBe(401);
    const locked = await post('/auth/login', { email: nadie, password: 'mala' });
    expect(locked.status).toBe(429);
    expect(((await locked.json()) as { message: string }).message).toMatch(/Demasiados intentos/);

    // Con la cuenta real y un reloj del pasado, para no dejarla bloqueada para el resto de pruebas.
    const auth = app.get(AuthService);
    expect((await post('/auth/login', { email, password: PASSWORD })).status).toBe(200); // un acierto borra los fallos previos
    const t0 = new Date(Date.now() - 2 * LOCK_MS);
    for (let i = 0; i < MAX_FAILURES; i++) expect(await auth.login(email, 'mala', t0)).toBeNull();
    expect(await auth.login(email, PASSWORD, t0)).toBe('locked'); // ni con la contraseña buena
    expect(await auth.login(email, PASSWORD, new Date(+t0 + LOCK_MS + 1))).toMatchObject({ token: expect.any(String) });
    expect((await post('/auth/login', { email, password: PASSWORD })).status).toBe(200);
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

  it('cambiar la contraseña exige la actual, cierra las otras sesiones y mantiene la propia', async () => {
    const NEW = 'nueva-clave-segura-456';
    const [mine, other] = [await login(), await login()];
    const change = (body: unknown) => post('/auth/password', body, mine);

    expect((await post('/auth/password', { currentPassword: PASSWORD, newPassword: NEW })).status).toBe(401); // sin sesión
    expect((await change({ currentPassword: PASSWORD, newPassword: 'corta' })).status).toBe(400);
    expect((await change({ currentPassword: PASSWORD, newPassword: PASSWORD })).status).toBe(400);
    const wrong = await change({ currentPassword: 'no-es-esta', newPassword: NEW });
    expect([wrong.status, ((await wrong.json()) as { message: string }).message]).toEqual([400, 'La contraseña actual no es correcta']);
    expect((await me(other)).status).toBe(200); // nada cambió todavía

    expect((await change({ currentPassword: PASSWORD, newPassword: NEW })).status).toBe(204);
    expect((await me(mine)).status).toBe(200);
    expect((await me(other)).status).toBe(401);
    expect((await post('/auth/login', { email, password: PASSWORD })).status).toBe(401);
    expect((await post('/auth/login', { email, password: NEW })).status).toBe(200);

    // Volver a la original, para las demás pruebas.
    expect((await change({ currentPassword: NEW, newPassword: PASSWORD })).status).toBe(204);
  });

  it('cambiar la contraseña con la actual mal también se bloquea tras 5 fallos', async () => {
    const auth = app.get(AuthService);
    const staff = (await (await me(await login())).json()) as StaffPrincipal;
    const t0 = new Date(Date.now() - 2 * LOCK_MS); // reloj del pasado: no deja la cuenta bloqueada
    for (let i = 0; i < MAX_FAILURES; i++) expect(await auth.changePassword(staff, 'x', 'mala', 'otra-clave-larga', t0)).toBe('wrong');
    expect(await auth.changePassword(staff, 'x', PASSWORD, 'otra-clave-larga', t0)).toBe('locked');
  });

  it('equipo: alta, contraseña nueva y baja, solo dentro de la clínica del administrador', async () => {
    const auth = app.get(AuthService);
    const admin = (await (await me(await login())).json()) as StaffPrincipal;
    const other = await createTestClinic(prisma);
    const outsider = await prisma.staffUser.create({ data: { clinicId: other.clinicId, email: `fuera-${crypto.randomUUID()}@prueba.test`, passwordHash: 'x', role: 'ADMIN' } });
    try {
      const nuevo = `Recep-${crypto.randomUUID()}@prueba.test`;
      const added = await auth.addMember(admin, nuevo, 'STAFF');
      if (added === 'exists') throw new Error('no debería existir');
      expect(await auth.addMember(admin, nuevo.toUpperCase(), 'ADMIN')).toBe('exists');
      const member = await prisma.staffUser.findUniqueOrThrow({ where: { email: nuevo.toLowerCase() } });
      expect([member.clinicId, member.role, member.passwordHash.includes(added.password)]).toEqual([clinicId, 'STAFF', false]);
      expect((await auth.team(clinicId)).map((u) => u.email)).toEqual(expect.arrayContaining([email, nuevo.toLowerCase()]));
      expect((await auth.team(clinicId)).some((u) => u.id === outsider.id)).toBe(false);

      // Entra con la contraseña generada; al reemplazarla, esa sesión se cierra y solo vale la nueva.
      const session = await auth.login(nuevo, added.password);
      if (!session || session === 'locked') throw new Error('no entró');
      const reset = await auth.resetMember(admin, member.id);
      if (!reset || reset === 'self') throw new Error('no se reemplazó');
      expect(await auth.principal(session.token)).toBeNull();
      expect(await auth.login(nuevo, added.password)).toBeNull();
      expect(await auth.login(nuevo, reset.password)).toMatchObject({ token: expect.any(String) });

      // Ni a uno mismo ni a alguien de otra clínica.
      expect(await auth.resetMember(admin, admin.userId)).toBe('self');
      expect(await auth.removeMember(admin, admin.userId)).toBe('self');
      expect(await auth.resetMember(admin, outsider.id)).toBeNull();
      expect(await auth.removeMember(admin, outsider.id)).toBe(false);
      expect(await prisma.staffUser.findUnique({ where: { id: outsider.id } })).toMatchObject({ passwordHash: 'x' });

      expect(await auth.removeMember(admin, member.id)).toBe(true);
      expect(await prisma.staffUser.count({ where: { id: member.id } })).toBe(0);
      expect(await prisma.session.count({ where: { staffUserId: member.id } })).toBe(0);
    } finally {
      await deleteTestClinic(prisma, other.clinicId);
    }
  });

  it('las rutas del equipo son solo para administradores', () => {
    const { team, addMember, resetMember, removeMember } = DashboardController.prototype;
    for (const route of [team, addMember, resetMember, removeMember]) expect(Reflect.getMetadata('__guards__', route)).toEqual([AdminGuard]);
  });

  it('logout invalida el token', async () => {
    const token = await login();
    expect((await post('/auth/logout', undefined, token)).status).toBe(204);
    expect((await me(token)).status).toBe(401);
  });
});
