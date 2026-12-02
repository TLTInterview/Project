import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { SESSION_COOKIE } from '../config';
import { AuthUser, IS_PUBLIC, ROLES } from '../common/auth-user';
import { SessionService } from './session.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Global guard: every route requires a valid session unless marked @Public().
 * Also enforces @Roles() and a CSRF header on state-changing requests
 * (in addition to the SameSite=Strict cookie).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();

    if (!SAFE_METHODS.has(req.method) && req.headers['x-requested-with'] !== 'pm-web') {
      throw new ForbiddenException('Missing request header');
    }

    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const token: string | undefined = req.cookies?.[SESSION_COOKIE];
    const user = token ? await this.sessions.validate(token) : null;
    if (!user) throw new UnauthorizedException('Your session has expired. Please sign in again.');
    req.user = user;

    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, targets);
    if (roles && !roles.includes(user.role)) throw new ForbiddenException('You do not have permission to do this.');
    return true;
  }
}
