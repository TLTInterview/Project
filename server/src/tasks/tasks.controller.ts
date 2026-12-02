import {
  BadRequestException,
  Body,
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
import { Prisma, Priority } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../common/access.service';
import { ActivityService, diff } from '../common/activity.service';
import { AuthUser, CurrentUser } from '../common/auth-user';
import { PrismaService } from '../common/prisma.service';
import { addDays, parse, todayUtc, zDate, zLabels, zPriority } from '../common/validation';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

const STEP = 1024;

const fieldsSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().max(50_000),
  assigneeId: z.string().uuid().nullable(),
  priority: zPriority,
  labels: zLabels,
  dueDate: zDate.nullable(),
  estimateHours: z.number().min(0).max(10_000).nullable(),
});
const createSchema = fieldsSchema.partial().extend({
  title: z.string().trim().min(1).max(300),
  columnId: z.string().uuid().optional(),
});
const updateSchema = fieldsSchema.partial();
const moveSchema = z.object({
  columnId: z.string().uuid(),
  /** Task directly above the drop point, if any. */
  prevId: z.string().uuid().nullable().optional(),
  /** Task directly below the drop point, if any. */
  nextId: z.string().uuid().nullable().optional(),
});

const person = { select: { id: true, name: true, isActive: true } } as const;

@Controller()
export class TasksController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  @Get('projects/:id/tasks')
  async list(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) projectId: string,
    @Query() query: Record<string, string | undefined>,
  ) {
    await this.access.project(user, projectId);
    const where: Prisma.TaskWhereInput = { projectId, deletedAt: null };
    const and: Prisma.TaskWhereInput[] = [];

    if (query.assignee === 'me') where.assigneeId = user.id;
    else if (query.assignee === 'none') where.assigneeId = null;
    else if (query.assignee && z.string().uuid().safeParse(query.assignee).success) where.assigneeId = query.assignee;

    if (query.priority && zPriority.safeParse(query.priority).success) where.priority = query.priority as Priority;
    if (query.label) where.labels = { has: query.label };
    if (query.q) and.push({ title: { contains: query.q, mode: 'insensitive' } });
    if (query.needsAssignee === '1') where.needsAssignee = true;

    const today = todayUtc();
    if (query.due === 'overdue') where.dueDate = { lt: today };
    else if (query.due === 'week') where.dueDate = { gte: today, lte: addDays(today, 7) };
    else if (query.due === 'none') where.dueDate = null;
    if (and.length) where.AND = and;

    const tasks = await this.prisma.task.findMany({
      where,
      orderBy: { position: 'asc' },
      include: {
        assignee: person,
        _count: { select: { comments: { where: { deletedAt: null } } } },
      },
    });
    const logged = await this.prisma.timeEntry.groupBy({
      by: ['taskId'],
      where: { taskId: { in: tasks.map((t) => t.id) } },
      _sum: { minutes: true },
    });
    const loggedByTask = new Map(logged.map((l) => [l.taskId, l._sum.minutes ?? 0]));
    return tasks.map(({ _count, ...t }) => ({ ...t, commentCount: _count.comments, loggedMinutes: loggedByTask.get(t.id) ?? 0 }));
  }

  @Post('projects/:id/tasks')
  async create(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) projectId: string, @Body() body: unknown) {
    const { project } = await this.access.project(user, projectId);
    const { estimateHours, columnId, ...data } = parse(createSchema, body);
    if (data.assigneeId) await this.access.assertAssignable(projectId, data.assigneeId);

    const column = columnId
      ? await this.prisma.kanbanColumn.findFirst({ where: { id: columnId, projectId } })
      : await this.prisma.kanbanColumn.findFirst({ where: { projectId }, orderBy: { position: 'asc' } });
    if (!column) throw new BadRequestException('Column not found in this project.');

    const task = await this.prisma.$transaction(async (tx) => {
      const { taskCounter } = await tx.project.update({ where: { id: projectId }, data: { taskCounter: { increment: 1 } } });
      const last = await tx.task.findFirst({ where: { columnId: column.id }, orderBy: { position: 'desc' }, select: { position: true } });
      const t = await tx.task.create({
        data: {
          ...data,
          projectId,
          number: taskCounter,
          columnId: column.id,
          position: (last?.position ?? 0) + STEP,
          reporterId: user.id,
          estimateMinutes: estimateHours == null ? null : Math.round(estimateHours * 60),
        },
      });
      await this.activity.log({ projectId, actorId: user.id, entityType: 'task', entityId: t.id, action: 'created', details: { title: t.title, column: column.name } }, tx);
      return t;
    });

    if (task.assigneeId) await this.notifyAssigned(task, project.code, user.id);
    this.realtime.boardChanged(projectId);
    return task;
  }

  @Get('tasks/:id')
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const task = await this.prisma.task.findFirst({
      where: { id, deletedAt: null },
      include: {
        project: { select: { id: true, code: true, name: true, leadId: true } },
        column: { select: { id: true, name: true } },
        assignee: person,
        reporter: person,
      },
    });
    if (!task) throw new NotFoundException('Task not found');
    const canManage = user.role === 'ADMIN' || task.project.leadId === user.id;
    return { ...task, permissions: { canDelete: canManage || task.reporterId === user.id } };
  }

  @Patch('tasks/:id')
  async update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { task, project } = await this.access.task(user, id);
    const { estimateHours, ...patch } = parse(updateSchema, body);
    const data: Prisma.TaskUncheckedUpdateInput = { ...patch };
    if (estimateHours !== undefined) data.estimateMinutes = estimateHours === null ? null : Math.round(estimateHours * 60);

    const assigneeChanged = patch.assigneeId !== undefined && patch.assigneeId !== task.assigneeId;
    if (assigneeChanged && patch.assigneeId) {
      await this.access.assertAssignable(task.projectId, patch.assigneeId);
      data.needsAssignee = false;
    }

    const updated = await this.prisma.task.update({ where: { id }, data });
    const changes = diff(task as unknown as Record<string, unknown>, { ...patch, ...(data.estimateMinutes !== undefined ? { estimateMinutes: data.estimateMinutes } : {}) });
    if (Object.keys(changes).length) {
      await this.activity.log({
        projectId: task.projectId,
        actorId: user.id,
        entityType: 'task',
        entityId: id,
        action: assigneeChanged ? 'reassigned' : 'updated',
        details: changes as Prisma.InputJsonValue,
      });
    }
    if (assigneeChanged && updated.assigneeId) await this.notifyAssigned(updated, project.code, user.id);
    this.realtime.boardChanged(task.projectId);
    return updated;
  }

  /** Any project member can move any task (between columns or within one). */
  @Post('tasks/:id/move')
  async move(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { task } = await this.access.task(user, id);
    const { columnId, prevId, nextId } = parse(moveSchema, body);
    const columns = await this.prisma.kanbanColumn.findMany({ where: { projectId: task.projectId }, select: { id: true, name: true } });
    const target = columns.find((c) => c.id === columnId);
    if (!target) throw new BadRequestException('Column not found in this project.');

    const position = await this.positionBetween(columnId, id, prevId ?? null, nextId ?? null);
    const updated = await this.prisma.task.update({ where: { id }, data: { columnId, position } });
    if (task.columnId !== columnId) {
      const from = columns.find((c) => c.id === task.columnId)?.name;
      await this.activity.log({ projectId: task.projectId, actorId: user.id, entityType: 'task', entityId: id, action: 'moved', details: { from, to: target.name } });
    }
    this.realtime.boardChanged(task.projectId);
    return updated;
  }

  /** Soft delete; allowed for the Team Lead, an Admin, or the task's reporter. */
  @Delete('tasks/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const { task, canManage } = await this.access.task(user, id);
    if (!canManage && task.reporterId !== user.id) throw new ForbiddenException('Only the reporter, Team Lead or an Admin can delete this task.');
    await this.prisma.task.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.prisma.timeEntry.updateMany({ where: { taskId: id, isRunning: true }, data: { isRunning: false, endedAt: new Date() } });
    await this.activity.log({ projectId: task.projectId, actorId: user.id, entityType: 'task', entityId: id, action: 'deleted', details: { title: task.title } });
    this.realtime.boardChanged(task.projectId);
  }

  @Get('tasks/:id/history')
  async history(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.access.task(user, id);
    return this.prisma.activityLog.findMany({
      where: { entityType: 'task', entityId: id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { actor: { select: { id: true, name: true } } },
    });
  }

  private async notifyAssigned(task: { id: string; projectId: string; number: number; title: string; assigneeId: string | null }, code: string, actorId: string) {
    await this.notifications.notify([task.assigneeId], {
      type: 'TASK_ASSIGNED',
      title: `Assigned to you: ${code}-${task.number}`,
      body: task.title,
      link: `/projects/${task.projectId}/board?task=${task.id}`,
      entityId: task.id,
    }, actorId);
  }

  /** Fractional positions between neighbours; renumbers the column when the gap gets too small. */
  private async positionBetween(columnId: string, movingId: string, prevId: string | null, nextId: string | null): Promise<number> {
    const load = async () => {
      const ids = [prevId, nextId].filter((x): x is string => !!x && x !== movingId);
      const rows = await this.prisma.task.findMany({ where: { id: { in: ids }, columnId, deletedAt: null }, select: { id: true, position: true } });
      return { prev: rows.find((r) => r.id === prevId), next: rows.find((r) => r.id === nextId) };
    };
    let { prev, next } = await load();

    if (!prev && !next) {
      if (prevId || nextId) {
        // Neighbours moved meanwhile: append to the end.
        const last = await this.prisma.task.findFirst({ where: { columnId, deletedAt: null, id: { not: movingId } }, orderBy: { position: 'desc' } });
        return (last?.position ?? 0) + STEP;
      }
      const first = await this.prisma.task.findFirst({ where: { columnId, deletedAt: null, id: { not: movingId } }, orderBy: { position: 'asc' } });
      return first ? first.position - STEP : STEP;
    }
    if (prev && next && next.position - prev.position < 1e-6) {
      const all = await this.prisma.task.findMany({ where: { columnId, id: { not: movingId } }, orderBy: { position: 'asc' }, select: { id: true } });
      await this.prisma.$transaction(all.map((t, i) => this.prisma.task.update({ where: { id: t.id }, data: { position: (i + 1) * STEP } })));
      ({ prev, next } = await load());
    }
    if (prev && next) return (prev.position + next.position) / 2;
    if (prev) {
      const after = await this.prisma.task.findFirst({ where: { columnId, deletedAt: null, id: { not: movingId }, position: { gt: prev.position } }, orderBy: { position: 'asc' } });
      return after ? (prev.position + after.position) / 2 : prev.position + STEP;
    }
    const before = await this.prisma.task.findFirst({ where: { columnId, deletedAt: null, id: { not: movingId }, position: { lt: next!.position } }, orderBy: { position: 'desc' } });
    return before ? (before.position + next!.position) / 2 : next!.position - STEP;
  }
}
