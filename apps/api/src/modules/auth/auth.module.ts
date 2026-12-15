import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, HttpStatus, Module, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { localDate } from '../../common/time.js';
import { AuthService, type StaffPrincipal } from './auth.service.js';
import { bearer, Staff, StaffGuard } from './staff.guard.js';

const loginSchema = z.object({ email: z.email().max(200), password: z.string().min(1).max(200) });
export const MIN_PASSWORD = 10;
const passwordSchema = z
  .object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(MIN_PASSWORD, `La contraseña nueva debe tener al menos ${MIN_PASSWORD} caracteres`).max(200) })
  .refine((b) => b.newPassword !== b.currentPassword, { message: 'La contraseña nueva debe ser distinta de la actual', path: ['newPassword'] });
const LOCKED = 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  async login(@Body({ schema: loginSchema }) body: z.infer<typeof loginSchema>) {
    const session = await this.auth.login(body.email, body.password);
    if (session === 'locked') throw new HttpException(LOCKED, HttpStatus.TOO_MANY_REQUESTS);
    if (!session) throw new UnauthorizedException('Email o contraseña incorrectos');
    return session;
  }

  /** Cambio de contraseña del usuario de la sesión. Cierra sus otras sesiones. */
  @Post('password')
  @HttpCode(204)
  @UseGuards(StaffGuard)
  async changePassword(@Staff() staff: StaffPrincipal, @Req() req: Request, @Body({ schema: passwordSchema }) body: z.infer<typeof passwordSchema>) {
    const r = await this.auth.changePassword(staff, bearer(req) ?? '', body.currentPassword, body.newPassword);
    if (r === 'locked') throw new HttpException(LOCKED, HttpStatus.TOO_MANY_REQUESTS);
    if (r === 'wrong') throw new BadRequestException('La contraseña actual no es correcta');
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request) {
    const token = bearer(req);
    if (token) await this.auth.logout(token);
  }

  @Get('me')
  @UseGuards(StaffGuard)
  me(@Staff() staff: StaffPrincipal) {
    // La hora la da la API: el panel no depende del reloj de su servidor para saber qué es "hoy" en la clínica.
    const now = new Date();
    return { ...staff, now: now.toISOString(), today: localDate(now, staff.timezone) };
  }
}

@Module({ controllers: [AuthController], providers: [AuthService, StaffGuard], exports: [AuthService, StaffGuard] })
export class AuthModule {}
