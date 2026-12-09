import { Body, Controller, Get, HttpCode, HttpException, HttpStatus, Module, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { localDate } from '../../common/time.js';
import { AuthService, type StaffPrincipal } from './auth.service.js';
import { bearer, Staff, StaffGuard } from './staff.guard.js';

const loginSchema = z.object({ email: z.email().max(200), password: z.string().min(1).max(200) });

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  async login(@Body({ schema: loginSchema }) body: z.infer<typeof loginSchema>) {
    const session = await this.auth.login(body.email, body.password);
    if (session === 'locked') throw new HttpException('Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.', HttpStatus.TOO_MANY_REQUESTS);
    if (!session) throw new UnauthorizedException('Email o contraseña incorrectos');
    return session;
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
