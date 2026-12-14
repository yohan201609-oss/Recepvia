// Guard de tenant: exige "Authorization: Bearer <token>" de una sesión vigente y deja el StaffPrincipal en la petición.
import { CanActivate, createParamDecorator, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService, type StaffPrincipal } from './auth.service.js';

type WithStaff = Request & { staff?: StaffPrincipal };

export const bearer = (req: Request) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];

@Injectable()
export class StaffGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<WithStaff>();
    const token = bearer(req);
    const staff = token ? await this.auth.principal(token) : null;
    if (!staff) throw new UnauthorizedException();
    req.staff = staff;
    return true;
  }
}

/** Solo administradores de la clínica. Va después de StaffGuard. */
@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    if (ctx.switchToHttp().getRequest<WithStaff>().staff?.role !== 'ADMIN') throw new ForbiddenException('Solo un administrador de la clínica puede hacer esto');
    return true;
  }
}

/** El usuario del panel de la petición (requiere StaffGuard). */
export const Staff = createParamDecorator((_: unknown, ctx: ExecutionContext): StaffPrincipal => {
  const staff = ctx.switchToHttp().getRequest<WithStaff>().staff;
  if (!staff) throw new UnauthorizedException();
  return staff;
});
