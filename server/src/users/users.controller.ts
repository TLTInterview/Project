import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { BCRYPT_ROUNDS } from '../auth/auth.controller';
import { SessionService } from '../auth/session.service';
import { ActivityService, diff } from '../common/activity.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth-user';
import { PrismaService } from '../common/prisma.service';
import { parse, zPassword } from '../common/validation';

const zRole = z.enum(['ADMIN', 'TEAM_LEAD', 'EMPLOYEE']);
const createSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(1).max(120),
  role: zRole,
  password: zPassword,
});
const updateSchema = z
  .object({
    email: z.string().trim().toLowerCase().email(),
    name: z.string().trim().min(1).max(120),
    role: zRole,
    isActive: z.boolean(),
  })
  .partial();
const resetSchema = z.object({ password: zPassword });

export const publicUserSelect = { id: true, name: true, email: true, role: true, isActive: true } as const;

@Controller('users')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly activity: ActivityService,
  ) {}

  @Get()
  @Roles('ADMIN')
  list(@Query('q') q?: string, @Query('role') role?: string) {
    const where: Prisma.UserWhereInput = {};
    if (role && (zRole.options as string[]).includes(role)) where.role = role as Role;
    if (q) where.OR = [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }];
    return this.prisma.user.findMany({
      where,
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      select: {
        ...publicUserSelect,
        lockedUntil: true,
        mustChangePassword: true,
        lastLoginAt: true,
        createdAt: true,
        _count: { select: { ledProjects: { where: { deletedAt: null } }, memberships: true } },
      },
    });
  }

  /** Active users of a role, for pickers. Admins pick leads; leads and admins pick employees. */
  @Get('directory')
  @Roles('ADMIN', 'TEAM_LEAD')
  directory(@CurrentUser() user: AuthUser, @Query('role') role?: string) {
    const wanted = role === 'TEAM_LEAD' && user.role === 'ADMIN' ? 'TEAM_LEAD' : 'EMPLOYEE';
    return this.prisma.user.findMany({
      where: { role: wanted, isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, email: true },
    });
  }

  @Post()
  @Roles('ADMIN')
  async create(@CurrentUser() actor: AuthUser, @Body() body: unknown) {
    const data = parse(createSchema, body);
    try {
      const user = await this.prisma.user.create({
        data: {
          email: data.email,
          name: data.name,
          role: data.role,
          passwordHash: await bcrypt.hash(data.password, BCRYPT_ROUNDS),
          mustChangePassword: true,
        },
        select: publicUserSelect,
      });
      await this.activity.log({ actorId: actor.id, entityType: 'user', entityId: user.id, action: 'created', details: { role: user.role } });
      return user;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('A user with this email already exists.');
      }
      throw e;
    }
  }

  @Patch(':id')
  @Roles('ADMIN')
  async update(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const patch = parse(updateSchema, body);
    const user = await this.prisma.user.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('User not found');

    if (id === actor.id && (patch.role && patch.role !== 'ADMIN' || patch.isActive === false)) {
      throw new BadRequestException('You cannot remove your own Admin role or deactivate yourself.');
    }

    if (patch.role && patch.role !== user.role) {
      // Roles are exclusive: a lead must hand over their projects, and an employee must leave theirs, first.
      if (user.role === 'TEAM_LEAD') {
        const led = await this.prisma.project.count({ where: { leadId: id, deletedAt: null } });
        if (led) throw new ConflictException(`This user leads ${led} project(s). Assign a different Team Lead first.`);
      }
      if (user.role === 'EMPLOYEE') {
        const memberOf = await this.prisma.projectMember.count({ where: { userId: id } });
        if (memberOf) throw new ConflictException(`This user is a member of ${memberOf} project(s). Remove them first.`);
      }
    }

    try {
      const updated = await this.prisma.user.update({ where: { id }, data: patch, select: publicUserSelect });
      if (patch.isActive === false || (patch.role && patch.role !== user.role)) {
        await this.sessions.destroyAllForUser(id);
      }
      await this.activity.log({
        actorId: actor.id,
        entityType: 'user',
        entityId: id,
        action: 'updated',
        details: diff({ email: user.email, name: user.name, role: user.role, isActive: user.isActive }, patch),
      });
      return updated;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('A user with this email already exists.');
      }
      throw e;
    }
  }

  /** Admin-performed reset (no email dependency in this release). User must choose a new password at next login. */
  @Post(':id/reset-password')
  @Roles('ADMIN')
  @HttpCode(204)
  async resetPassword(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { password } = parse(resetSchema, body);
    const result = await this.prisma.user.updateMany({
      where: { id },
      data: {
        passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
        mustChangePassword: true,
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    if (!result.count) throw new NotFoundException('User not found');
    await this.sessions.destroyAllForUser(id);
    await this.activity.log({ actorId: actor.id, entityType: 'user', entityId: id, action: 'password_reset' });
  }

  @Post(':id/unlock')
  @Roles('ADMIN')
  @HttpCode(204)
  async unlock(@Param('id', ParseUUIDPipe) id: string) {
    await this.prisma.user.updateMany({ where: { id }, data: { failedLoginCount: 0, lockedUntil: null } });
  }
}
