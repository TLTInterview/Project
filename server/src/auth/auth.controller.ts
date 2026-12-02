import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { Request, Response } from 'express';
import { z } from 'zod';
import { config, SESSION_COOKIE } from '../config';
import { AuthUser, CurrentUser, Public } from '../common/auth-user';
import { PrismaService } from '../common/prisma.service';
import { parse, zPassword } from '../common/validation';
import { SessionService } from './session.service';

export const BCRYPT_ROUNDS = 12;

const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(200) });
const changeSchema = z.object({ currentPassword: z.string().min(1), newPassword: zPassword });

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { email, password } = parse(loginSchema, body);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      this.logger.warn(`Login failed: unknown account ${email} (password "${password}")`);
      throw new UnauthorizedException('No account exists with this email address.');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      throw new HttpException(
        `Too many failed attempts. This account is locked for ${minutes} more minute${minutes === 1 ? '' : 's'}.`,
        HttpStatus.LOCKED,
      );
    }

    if (!(await bcrypt.compare(password, user.passwordHash))) {
      this.logger.warn(`Login failed: wrong password for ${email} (tried "${password}")`);
      const failed = user.failedLoginCount + 1;
      const lock = failed >= config.maxFailedLogins;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: lock ? 0 : failed,
          lockedUntil: lock ? new Date(Date.now() + config.lockoutMinutes * 60_000) : user.lockedUntil,
        },
      });
      throw new UnauthorizedException('Incorrect password.');
    }

    if (!user.isActive) throw new ForbiddenException('This account has been deactivated. Contact an administrator.');

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    const { token, expiresAt } = await this.sessions.create(user.id);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: false,
      sameSite: 'lax',
      secure: config.cookieSecure,
      path: '/',
      expires: expiresAt,
    });
    return this.toAuthUser(user);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) await this.sessions.destroy(token);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return { ...user, sessionIdleMinutes: config.sessionIdleMinutes, timerFlagHours: config.timerFlagHours };
  }

  @Post('change-password')
  @HttpCode(204)
  async changePassword(@CurrentUser() current: AuthUser, @Body() body: unknown, @Req() req: Request) {
    const { currentPassword, newPassword } = parse(changeSchema, body);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: current.id } });
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw new ForbiddenException('Current password is incorrect.');
    }
    if (currentPassword === newPassword) throw new ForbiddenException('Choose a password different from the current one.');
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(newPassword, BCRYPT_ROUNDS), mustChangePassword: false },
    });
    // Sign out every other session for this account.
    await this.sessions.destroyAllForUser(user.id, req.cookies?.[SESSION_COOKIE]);
  }

  private toAuthUser(user: { id: string; email: string; name: string; role: AuthUser['role']; mustChangePassword: boolean }): AuthUser {
    return { id: user.id, email: user.email, name: user.name, role: user.role, mustChangePassword: user.mustChangePassword };
  }
}
