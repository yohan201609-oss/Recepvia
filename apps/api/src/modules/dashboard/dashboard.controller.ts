// REST del panel. Todo pasa por StaffGuard: clinicId sale de la sesión. Entradas validadas con zod.
import {
  ArgumentsHost, BadRequestException, Body, Catch, ConflictException, Controller, Delete, ExceptionFilter, Get, HttpCode, HttpStatus, NotFoundException, Param, Post, Put,
  Query, UseFilters, UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { OutsideWindowError } from '../conversations/messenger.service.js';
import { SchedulingError } from '../scheduling/scheduling.service.js';
import { AuthService, type StaffPrincipal } from '../auth/auth.service.js';
import { AdminGuard, Staff, StaffGuard } from '../auth/staff.guard.js';
import { PatientsService } from '../patients/patients.service.js';
import { DashboardService } from './dashboard.service.js';

const id = z.string().trim().min(1).max(64);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Formato YYYY-MM-DD');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Formato HH:mm');
const localDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, 'Formato YYYY-MM-DDTHH:mm');
const optionalText = (max: number) => z.string().trim().max(max).transform((s) => s || null).nullable().default(null);

export const schemas = {
  agenda: z.object({ from: day, to: day }),
  appointment: z.object({
    phone: z.string().trim().min(7).max(25),
    name: optionalText(80),
    serviceId: id,
    professionalId: id,
    date: day,
    time: hhmm,
  }),
  outcome: z.object({ status: z.enum(['COMPLETED', 'NO_SHOW']) }),
  timeOff: z.object({ professionalId: id.nullable().default(null), from: localDateTime, to: localDateTime, reason: optionalText(120), force: z.boolean().default(false) }),
  mode: z.object({ mode: z.enum(['AGENT', 'HUMAN']) }),
  reply: z.object({ text: z.string().trim().min(1).max(4096) }),
  findPatient: z.object({ phone: z.string().trim().min(7).max(25) }),
  baseline: z.object({ noShowRate: z.number().min(0).max(100).nullable() }),
  member: z.object({ email: z.email('Email no válido').max(200), role: z.enum(['ADMIN', 'STAFF']) }),
  clinic: z.object({
    name: z.string().trim().min(1).max(120),
    address: optionalText(200),
    mapsUrl: z.url({ protocol: /^https$/ }).max(500).nullable().default(null),
    faq: z.record(z.string().trim().min(1).max(40), z.string().trim().min(1).max(1000)).refine((f) => Object.keys(f).length <= 30, 'Máximo 30 temas'),
  }),
  service: z.object({
    name: z.string().trim().min(1).max(80),
    durationMinutes: z.number().int().min(5).max(480),
    priceText: optionalText(60),
    active: z.boolean(),
    professionalIds: z.array(id).max(50),
  }),
  professional: z.object({
    name: z.string().trim().min(1).max(80),
    active: z.boolean(),
    weeklyHours: z
      .array(z.object({ weekday: z.number().int().min(0).max(6), start: hhmm, end: hhmm }).refine((h) => h.start < h.end, 'El turno debe terminar después de empezar'))
      .max(28),
  }),
};

/** Errores de dominio → HTTP con un mensaje que el panel puede mostrar tal cual. */
@Catch(SchedulingError, OutsideWindowError)
class DomainErrorFilter implements ExceptionFilter {
  catch(e: SchedulingError | OutsideWindowError, host: ArgumentsHost) {
    const status =
      e instanceof OutsideWindowError ? HttpStatus.CONFLICT
      : e.code === 'NOT_FOUND' ? HttpStatus.NOT_FOUND
      : e.code === 'INVALID' ? HttpStatus.BAD_REQUEST
      : HttpStatus.CONFLICT;
    const message =
      e instanceof OutsideWindowError ? 'Pasaron más de 24 h desde el último mensaje del paciente: WhatsApp no permite escribirle texto libre.' : e.message;
    host.switchToHttp().getResponse<Response>().status(status).json({ statusCode: status, code: e instanceof SchedulingError ? e.code : 'OUTSIDE_WINDOW', message });
  }
}

@Controller('dashboard')
@UseGuards(StaffGuard)
@UseFilters(DomainErrorFilter)
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly patients: PatientsService,
    private readonly auth: AuthService,
  ) {}

  @Get('agenda')
  agenda(@Staff() s: StaffPrincipal, @Query({ schema: schemas.agenda }) q: z.infer<typeof schemas.agenda>) {
    return this.dashboard.agenda(s.clinicId, q.from, q.to);
  }

  @Post('appointments')
  createAppointment(@Staff() s: StaffPrincipal, @Body({ schema: schemas.appointment }) b: z.infer<typeof schemas.appointment>) {
    return this.dashboard.createAppointment(s.clinicId, b);
  }

  @Post('appointments/:id/outcome')
  outcome(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) apptId: string, @Body({ schema: schemas.outcome }) b: z.infer<typeof schemas.outcome>) {
    return this.dashboard.setOutcome(s.clinicId, apptId, b.status);
  }

  @Post('appointments/:id/cancel')
  cancel(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) apptId: string) {
    return this.dashboard.cancel(s.clinicId, apptId);
  }

  @Post('time-off')
  createTimeOff(@Staff() s: StaffPrincipal, @Body({ schema: schemas.timeOff }) b: z.infer<typeof schemas.timeOff>) {
    return this.dashboard.createTimeOff(s.clinicId, b);
  }

  @Delete('time-off/:id')
  @HttpCode(204)
  deleteTimeOff(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) timeOffId: string) {
    return this.dashboard.deleteTimeOff(s.clinicId, timeOffId);
  }

  @Get('conversations')
  conversations(@Staff() s: StaffPrincipal) {
    return this.dashboard.conversations(s.clinicId);
  }

  @Get('pending')
  async pending(@Staff() s: StaffPrincipal) {
    return { conversations: await this.dashboard.pendingCount(s.clinicId) };
  }

  @Get('conversations/:id')
  conversation(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) convId: string) {
    return this.dashboard.conversation(s.clinicId, convId);
  }

  @Post('conversations/:id/mode')
  @HttpCode(204)
  setMode(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) convId: string, @Body({ schema: schemas.mode }) b: z.infer<typeof schemas.mode>) {
    return this.dashboard.setMode(s.clinicId, convId, b.mode);
  }

  @Post('conversations/:id/reply')
  @HttpCode(204)
  reply(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) convId: string, @Body({ schema: schemas.reply }) b: z.infer<typeof schemas.reply>) {
    return this.dashboard.reply(s.clinicId, convId, b.text);
  }

  @Get('config')
  config(@Staff() s: StaffPrincipal) {
    return this.dashboard.config(s.clinicId);
  }

  @Put('clinic')
  @HttpCode(204)
  updateClinic(@Staff() s: StaffPrincipal, @Body({ schema: schemas.clinic }) b: z.infer<typeof schemas.clinic>) {
    return this.dashboard.updateClinic(s.clinicId, b);
  }

  @Post('services')
  createService(@Staff() s: StaffPrincipal, @Body({ schema: schemas.service }) b: z.infer<typeof schemas.service>) {
    return this.dashboard.saveService(s.clinicId, null, b);
  }

  @Put('services/:id')
  updateService(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) serviceId: string, @Body({ schema: schemas.service }) b: z.infer<typeof schemas.service>) {
    return this.dashboard.saveService(s.clinicId, serviceId, b);
  }

  @Post('professionals')
  createProfessional(@Staff() s: StaffPrincipal, @Body({ schema: schemas.professional }) b: z.infer<typeof schemas.professional>) {
    return this.dashboard.saveProfessional(s.clinicId, null, b);
  }

  @Put('professionals/:id')
  updateProfessional(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) profId: string, @Body({ schema: schemas.professional }) b: z.infer<typeof schemas.professional>) {
    return this.dashboard.saveProfessional(s.clinicId, profId, b);
  }

  // Datos de un paciente (Ley 172-13), solo administradores. La búsqueda es POST para que el teléfono no quede en URLs ni logs.
  @Post('patients/find')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  findPatient(@Staff() s: StaffPrincipal, @Body({ schema: schemas.findPatient }) b: z.infer<typeof schemas.findPatient>) {
    return this.patients.findByPhone(s.clinicId, b.phone);
  }

  @Get('patients/:id')
  @UseGuards(AdminGuard)
  exportPatient(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) patientId: string) {
    return this.patients.export(s.clinicId, patientId);
  }

  @Delete('patients/:id')
  @HttpCode(204)
  @UseGuards(AdminGuard)
  erasePatient(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) patientId: string) {
    return this.patients.erase(s.clinicId, patientId, s.userId);
  }

  // --- Equipo (solo administradores) ---

  @Get('staff')
  @UseGuards(AdminGuard)
  team(@Staff() s: StaffPrincipal) {
    return this.auth.team(s.clinicId);
  }

  @Post('staff')
  @UseGuards(AdminGuard)
  async addMember(@Staff() s: StaffPrincipal, @Body({ schema: schemas.member }) b: z.infer<typeof schemas.member>) {
    const r = await this.auth.addMember(s, b.email, b.role);
    if (r === 'exists') throw new ConflictException('Ya existe un usuario con ese email');
    return r;
  }

  @Post('staff/:id/password')
  @UseGuards(AdminGuard)
  async resetMember(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) userId: string) {
    const r = await this.auth.resetMember(s, userId);
    if (r === 'self') throw new BadRequestException('Tu propia contraseña se cambia en Mi cuenta');
    if (!r) throw new NotFoundException('Ese usuario no es de tu clínica');
    return r;
  }

  @Delete('staff/:id')
  @HttpCode(204)
  @UseGuards(AdminGuard)
  async removeMember(@Staff() s: StaffPrincipal, @Param('id', { schema: id }) userId: string) {
    const r = await this.auth.removeMember(s, userId);
    if (r === 'self') throw new BadRequestException('No puedes quitarte a ti mismo');
    if (!r) throw new NotFoundException('Ese usuario no es de tu clínica');
  }

  @Get('results')
  results(@Staff() s: StaffPrincipal) {
    return this.dashboard.results(s.clinicId);
  }

  @Put('baseline')
  @HttpCode(204)
  setBaseline(@Staff() s: StaffPrincipal, @Body({ schema: schemas.baseline }) b: z.infer<typeof schemas.baseline>) {
    return this.dashboard.setBaseline(s.clinicId, b.noShowRate);
  }
}
