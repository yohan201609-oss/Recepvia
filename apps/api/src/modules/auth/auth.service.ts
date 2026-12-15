// Sesiones del panel: token aleatorio para el navegador, solo su SHA-256 en la base.
import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma.service.js';
import { DUMMY_HASH, hashPassword, verifyPassword } from './password.js';

export const SESSION_TTL_MS = 7 * 86_400_000;
export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60_000;

/** Quién hace la petición. clinicId sale siempre de aquí, nunca del cliente. */
export type StaffPrincipal = { userId: string; clinicId: string; email: string; role: string; clinicName: string; timezone: string };

const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');
/** Contraseña inicial o de reemplazo: 16 caracteres aleatorios. La persona la cambia luego en Mi cuenta. */
export const generatePassword = () => randomBytes(12).toString('base64url');
export type Role = 'ADMIN' | 'STAFF';

@Injectable()
export class AuthService {
  // Fallos por email (exista o no la cuenta, para no revelar cuáles existen). El panel llama desde su servidor,
  // así que la IP sería siempre la del panel: se limita por cuenta.
  // ponytail: en memoria, vale con una sola instancia de la API; con varias, pasar a Redis (INCR + EXPIRE).
  private readonly failures = new Map<string, { count: number; until: number }>();
  private readonly log = new Logger(AuthService.name);

  constructor(private readonly prisma: PrismaService) {}

  async login(email: string, password: string, now = new Date()): Promise<{ token: string; expiresAt: Date } | 'locked' | null> {
    const key = email.trim().toLowerCase();
    if (this.isLocked(key, now)) return 'locked';

    const user = await this.prisma.staffUser.findUnique({ where: { email: key } });
    const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) return this.fail(key, now);
    this.failures.delete(key);

    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(+now + SESSION_TTL_MS);
    await this.prisma.$transaction([
      this.prisma.session.deleteMany({ where: { staffUserId: user.id, expiresAt: { lte: now } } }), // limpieza de vencidas
      this.prisma.session.create({ data: { id: sha256(token), staffUserId: user.id, clinicId: user.clinicId, expiresAt } }),
    ]);
    return { token, expiresAt };
  }

  /**
   * Cambia la contraseña comprobando la actual (cuenta como intento fallido si no coincide) y cierra las demás
   * sesiones del usuario: si alguien más la conocía, queda fuera.
   */
  async changePassword(staff: StaffPrincipal, token: string, current: string, next: string, now = new Date()): Promise<'ok' | 'wrong' | 'locked'> {
    const key = staff.email.toLowerCase();
    if (this.isLocked(key, now)) return 'locked';
    const user = await this.prisma.staffUser.findUniqueOrThrow({ where: { id: staff.userId } });
    if (!(await verifyPassword(current, user.passwordHash))) return this.fail(key, now) ?? 'wrong';
    this.failures.delete(key);
    await this.prisma.$transaction([
      this.prisma.staffUser.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(next) } }),
      this.prisma.session.deleteMany({ where: { staffUserId: user.id, id: { not: sha256(token) } } }),
    ]);
    return 'ok';
  }

  // --- Equipo de la clínica. Solo administradores (AdminGuard en el controlador). Todo filtrado por clinicId. ---

  team(clinicId: string) {
    return this.prisma.staffUser.findMany({ where: { clinicId }, select: { id: true, email: true, role: true }, orderBy: { email: 'asc' } });
  }

  /** Alta con contraseña aleatoria, que se devuelve una sola vez (solo se guarda su hash). */
  async addMember(admin: StaffPrincipal, email: string, role: Role): Promise<{ password: string } | 'exists'> {
    const password = generatePassword();
    try {
      const user = await this.prisma.staffUser.create({ data: { clinicId: admin.clinicId, email: email.toLowerCase(), role, passwordHash: await hashPassword(password) } });
      this.log.log(`Usuario ${user.id} (${role}) añadido por ${admin.userId}`);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return 'exists'; // el email es único en todo Recepvia
      throw e;
    }
    return { password };
  }

  /** Para quien olvidó su contraseña: una nueva, se cierran sus sesiones y se le quita el bloqueo por intentos. */
  async resetMember(admin: StaffPrincipal, id: string): Promise<{ password: string } | 'self' | null> {
    if (id === admin.userId) return 'self';
    const user = await this.prisma.staffUser.findFirst({ where: { id, clinicId: admin.clinicId } });
    if (!user) return null;
    const password = generatePassword();
    await this.prisma.$transaction([
      this.prisma.staffUser.update({ where: { id }, data: { passwordHash: await hashPassword(password) } }),
      this.prisma.session.deleteMany({ where: { staffUserId: id } }),
    ]);
    this.failures.delete(user.email);
    this.log.log(`Contraseña de ${id} reemplazada por ${admin.userId}`);
    return { password };
  }

  /** Quita a alguien del equipo; sus sesiones caen con él (onDelete: Cascade). A uno mismo no. */
  async removeMember(admin: StaffPrincipal, id: string): Promise<boolean | 'self'> {
    if (id === admin.userId) return 'self';
    const { count } = await this.prisma.staffUser.deleteMany({ where: { id, clinicId: admin.clinicId } });
    if (count) this.log.log(`Usuario ${id} quitado por ${admin.userId}`);
    return count > 0;
  }

  private isLocked(key: string, now: Date) {
    const f = this.failures.get(key);
    return !!f && f.until > +now && f.count >= MAX_FAILURES;
  }

  private fail(key: string, now: Date): null {
    const f = this.failures.get(key);
    if (f && f.until > +now) f.count++;
    else this.failures.set(key, { count: 1, until: +now + LOCK_MS });
    if (this.failures.size > 10_000) for (const [k, v] of this.failures) if (v.until <= +now) this.failures.delete(k);
    return null;
  }

  async logout(token: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sha256(token) } });
  }

  async principal(token: string, now = new Date()): Promise<StaffPrincipal | null> {
    const s = await this.prisma.session.findUnique({
      where: { id: sha256(token) },
      include: { staffUser: { select: { id: true, email: true, role: true, clinicId: true } }, clinic: { select: { name: true, timezone: true } } },
    });
    if (!s || s.expiresAt <= now || s.staffUser.clinicId !== s.clinicId) return null;
    return { userId: s.staffUser.id, clinicId: s.clinicId, email: s.staffUser.email, role: s.staffUser.role, clinicName: s.clinic.name, timezone: s.clinic.timezone };
  }
}
