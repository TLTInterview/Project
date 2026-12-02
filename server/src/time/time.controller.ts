import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../common/access.service';
import { ActivityService, diff } from '../common/activity.service';
import { AuthUser, CurrentUser } from '../common/auth-user';
import { PrismaService } from '../common/prisma.service';
import { addDays, parse, todayUtc, zDate } from '../common/validation';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { minutesBetween, TimeService } from './time.service';

const manualSchema = z.object({
  workDate: zDate,
  minutes: z.number().int().min(1).max(24 * 60),
  note: z.string().trim().max(1000).default(''),
});
const editSchema = manualSchema.partial();
const startSchema = z.object({ stopCurrent: z.boolean().optional() });
const stopSchema = z.object({ endedAt: z.string().datetime().optional() });

const entryInclude = {
  user: { select: { id: true, name: true } },
  task: { select: { id: true, number: true, title: true, projectId: true, project: { select: { code: true, name: true } } } },
} as const;

function range(from?: string, to?: string) {
  const f = from ? zDate.safeParse(from) : null;
  const t = to ? zDate.safeParse(to) : null;
  const end = t?.success ? t.data : todayUtc();
  const start = f?.success ? f.data : addDays(end, -6);
  if (start > end) throw new BadRequestException('"from" must be on or before "to".');
  return { gte: start, lte: end };
}

@Controller()
export class TimeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly activity: ActivityService,
    private readonly realtime: RealtimeGateway,
    private readonly time: TimeService,
  ) {}

  /** Estimate vs logged with per-person breakdown (all members); entry detail is own-only for Employees. */
  @Get('tasks/:id/time')
  async forTask(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) taskId: string) {
    const { task, canManage } = await this.access.task(user, taskId);
    const entries = await this.prisma.timeEntry.findMany({
      where: { taskId },
      orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
      include: { user: { select: { id: true, name: true } } },
    });
    const byUser = new Map<string, { user: { id: string; name: string }; minutes: number }>();
    for (const e of entries) {
      const row = byUser.get(e.userId) ?? { user: e.user, minutes: 0 };
      row.minutes += e.minutes;
      byUser.set(e.userId, row);
    }
    return {
      estimateMinutes: task.estimateMinutes,
      loggedMinutes: entries.reduce((sum, e) => sum + e.minutes, 0),
      byUser: [...byUser.values()].sort((a, b) => b.minutes - a.minutes),
      entries: entries
        .filter((e) => canManage || e.userId === user.id)
        .map((e) => ({ ...e, canEdit: canManage || e.userId === user.id })),
    };
  }

  @Post('tasks/:id/time')
  async logManual(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) taskId: string, @Body() body: unknown) {
    const { task } = await this.access.task(user, taskId);
    const data = parse(manualSchema, body);
    if (data.workDate > addDays(todayUtc(), 1)) throw new BadRequestException('You cannot log time in the future.');
    const entry = await this.prisma.timeEntry.create({ data: { ...data, taskId, userId: user.id } });
    await this.activity.log({ projectId: task.projectId, actorId: user.id, entityType: 'time_entry', entityId: entry.id, action: 'created', details: { taskId, minutes: entry.minutes } });
    this.realtime.boardChanged(task.projectId);
    return entry;
  }

  @Get('time/timer')
  async current(@CurrentUser() user: AuthUser) {
    return this.prisma.timeEntry.findFirst({ where: { userId: user.id, isRunning: true }, include: entryInclude });
  }

  /** One running timer per user. If another is running, the client must confirm with stopCurrent. */
  @Post('tasks/:id/timer')
  async start(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) taskId: string, @Body() body: unknown) {
    await this.access.task(user, taskId);
    const { stopCurrent } = parse(startSchema, body ?? {});
    const running = await this.prisma.timeEntry.findFirst({ where: { userId: user.id, isRunning: true }, include: entryInclude });
    if (running) {
      if (running.taskId === taskId) return running;
      if (!stopCurrent) {
        throw new ConflictException({
          message: `A timer is already running on ${running.task.project.code}-${running.task.number}.`,
          code: 'TIMER_RUNNING',
        });
      }
      await this.time.stopRunning(user.id);
    }
    const now = new Date();
    try {
      return await this.prisma.timeEntry.create({
        data: { taskId, userId: user.id, workDate: todayUtc(), startedAt: now, isRunning: true },
        include: entryInclude,
      });
    } catch (e) {
      // Partial unique index guards against two simultaneous starts.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A timer is already running.');
      throw e;
    }
  }

  /** Stops the running timer. endedAt lets the user correct a timer left running by mistake. */
  @Post('time/timer/stop')
  async stop(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const { endedAt } = parse(stopSchema, body ?? {});
    const running = await this.prisma.timeEntry.findFirst({ where: { userId: user.id, isRunning: true }, include: { task: { select: { projectId: true } } } });
    if (!running) throw new NotFoundException('No timer is running.');
    const end = endedAt ? new Date(endedAt) : new Date();
    if (end < running.startedAt! || end > new Date(Date.now() + 60_000)) {
      throw new BadRequestException('The stop time must be between the start time and now.');
    }
    const entry = await this.prisma.timeEntry.update({
      where: { id: running.id },
      data: { isRunning: false, endedAt: end, minutes: minutesBetween(running.startedAt!, end) },
    });
    if (endedAt) {
      await this.activity.log({ projectId: running.task.projectId, actorId: user.id, entityType: 'time_entry', entityId: entry.id, action: 'timer_corrected', details: { endedAt: end.toISOString(), minutes: entry.minutes } });
    }
    this.realtime.boardChanged(running.task.projectId);
    return entry;
  }

  @Patch('time/:id')
  async edit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const entry = await this.editableEntry(user, id);
    if (entry.isRunning) throw new ConflictException('Stop the timer before editing this entry.');
    const patch = parse(editSchema, body);
    const updated = await this.prisma.timeEntry.update({ where: { id }, data: patch });
    await this.activity.log({
      projectId: entry.task.projectId,
      actorId: user.id,
      entityType: 'time_entry',
      entityId: id,
      action: 'updated',
      details: { ownerId: entry.userId, ...diff(entry as unknown as Record<string, unknown>, patch) } as Prisma.InputJsonValue,
    });
    this.realtime.boardChanged(entry.task.projectId);
    return updated;
  }

  @Delete('time/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const entry = await this.editableEntry(user, id);
    await this.prisma.timeEntry.delete({ where: { id } });
    await this.activity.log({ projectId: entry.task.projectId, actorId: user.id, entityType: 'time_entry', entityId: id, action: 'deleted', details: { ownerId: entry.userId, minutes: entry.minutes, taskId: entry.taskId } });
    this.realtime.boardChanged(entry.task.projectId);
  }

  /** My entries, limited to projects I can still access. */
  @Get('time/mine')
  async mine(@CurrentUser() user: AuthUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.prisma.timeEntry.findMany({
      where: { userId: user.id, workDate: range(from, to), task: { deletedAt: null, project: this.access.projectScope(user) } },
      orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
      include: entryInclude,
    });
  }

  /** Project timesheet: Team Lead of the project or Admin. */
  @Get('projects/:id/time')
  async forProject(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) projectId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('userId') userId?: string,
  ) {
    await this.access.project(user, projectId, { manage: true });
    return this.prisma.timeEntry.findMany({
      where: {
        workDate: range(from, to),
        task: { projectId, deletedAt: null },
        ...(userId && z.string().uuid().safeParse(userId).success ? { userId } : {}),
      },
      orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
      include: entryInclude,
    });
  }

  /** Employees: own only. Team Lead: own and their projects'. Admin: any. */
  private async editableEntry(user: AuthUser, id: string) {
    const entry = await this.prisma.timeEntry.findUnique({ where: { id }, include: { task: { select: { projectId: true } } } });
    if (!entry) throw new NotFoundException('Time entry not found');
    const { canManage } = await this.access.project(user, entry.task.projectId).catch(() => {
      throw new NotFoundException('Time entry not found');
    });
    if (!canManage && entry.userId !== user.id) throw new ForbiddenException('You can only change your own time entries.');
    return entry;
  }
}
