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
  Put,
  Query,
} from '@nestjs/common';
import { Prisma, ProjectStatus } from '@prisma/client';
import { z } from 'zod';
import { AccessService } from '../common/access.service';
import { ActivityService, diff } from '../common/activity.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth-user';
import { PrismaService } from '../common/prisma.service';
import { parse, zDate, zLabels, zPriority } from '../common/validation';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { TimeService } from '../time/time.service';
import { projectHealth, ProjectStatsService } from './project-stats';

export const DEFAULT_COLUMNS = ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done'];
const zStatus = z.enum(['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED']);

const detailsSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(20_000),
  client: z.string().trim().max(160),
  priority: zPriority,
  status: zStatus,
  startDate: zDate.nullable(),
  targetEndDate: zDate.nullable(),
  tags: zLabels,
});
const createSchema = detailsSchema.partial().extend({
  name: z.string().trim().min(1).max(160),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Code must be 2–10 letters/digits, starting with a letter'),
  leadId: z.string().uuid(),
});
const updateSchema = detailsSchema.partial();
const leadSchema = z.object({ leadId: z.string().uuid() });
const membersSchema = z.object({ userIds: z.array(z.string().uuid()).min(1).max(200) });
const columnSchema = z.object({ name: z.string().trim().min(1).max(60), wipLimit: z.number().int().min(1).max(999).nullable().optional() });
const columnUpdateSchema = columnSchema.partial();
const orderSchema = z.object({ columnIds: z.array(z.string().uuid()).min(1) });

const personSelect = { id: true, name: true, email: true, isActive: true } as const;

@Controller()
export class ProjectsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
    private readonly stats: ProjectStatsService,
    private readonly time: TimeService,
  ) {}

  // ---------- Projects ----------

  @Get('projects')
  async list(@CurrentUser() user: AuthUser, @Query('q') q?: string, @Query('status') status?: string) {
    const where: Prisma.ProjectWhereInput = { ...this.access.projectScope(user) };
    if (status && (zStatus.options as string[]).includes(status)) where.status = status as ProjectStatus;
    else if (status !== 'ALL') where.status = { not: 'ARCHIVED' };
    if (q) where.OR = [{ name: { contains: q, mode: 'insensitive' } }, { code: { contains: q, mode: 'insensitive' } }, { client: { contains: q, mode: 'insensitive' } }];

    const projects = await this.prisma.project.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }],
      include: { lead: { select: personSelect }, _count: { select: { members: true } } },
    });
    const stats = await this.stats.forProjects(projects.map((p) => p.id));
    return projects.map(({ taskCounter: _tc, ...p }) => {
      const s = stats.get(p.id)!;
      return { ...p, stats: s, health: projectHealth(p, s) };
    });
  }

  @Post('projects')
  @Roles('ADMIN')
  async create(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const data = parse(createSchema, body);
    await this.assertLeadCandidate(data.leadId);
    try {
      const project = await this.prisma.$transaction(async (tx) => {
        const p = await tx.project.create({
          data: {
            ...data,
            columns: { create: DEFAULT_COLUMNS.map((name, position) => ({ name, position })) },
          },
        });
        await this.activity.log({ projectId: p.id, actorId: user.id, entityType: 'project', entityId: p.id, action: 'created', details: { name: p.name, code: p.code } }, tx);
        return p;
      });
      await this.notifications.notify([project.leadId], {
        type: 'PROJECT_ASSIGNED',
        title: `You are the Team Lead for ${project.code}`,
        body: project.name,
        link: `/projects/${project.id}`,
        entityId: project.id,
      }, user.id);
      return project;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(`Project code ${data.code} is already in use.`);
      }
      throw e;
    }
  }

  @Get('projects/:id')
  async get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const access = await this.access.project(user, id);
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id },
      include: {
        lead: { select: personSelect },
        members: { include: { user: { select: personSelect } }, orderBy: { addedAt: 'asc' } },
        columns: { orderBy: { position: 'asc' } },
      },
    });
    const s = (await this.stats.forProjects([id])).get(id)!;
    const { taskCounter: _tc, ...rest } = project;
    return {
      ...rest,
      members: project.members.map((m) => ({ ...m.user, addedAt: m.addedAt })),
      stats: s,
      health: projectHealth(project, s),
      permissions: { canManage: access.canManage, isAdmin: access.isAdmin },
    };
  }

  @Patch('projects/:id')
  async update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const access = await this.access.project(user, id, { manage: true });
    const patch = parse(updateSchema, body);
    const before = await this.prisma.project.findUniqueOrThrow({ where: { id } });
    const archiving = patch.status !== undefined && (patch.status === 'ARCHIVED') !== (before.status === 'ARCHIVED');
    if (archiving && !access.isAdmin) throw new ForbiddenException('Only an Admin can archive or restore a project.');

    const updated = await this.prisma.project.update({ where: { id }, data: patch });
    const changes = diff(before as unknown as Record<string, unknown>, patch);
    if (Object.keys(changes).length) {
      await this.activity.log({ projectId: id, actorId: user.id, entityType: 'project', entityId: id, action: 'updated', details: changes as Prisma.InputJsonValue });
    }
    this.realtime.boardChanged(id);
    return updated;
  }

  /** Soft delete. */
  @Delete('projects/:id')
  @Roles('ADMIN')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.access.project(user, id);
    await this.prisma.project.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.activity.log({ projectId: id, actorId: user.id, entityType: 'project', entityId: id, action: 'deleted' });
  }

  @Put('projects/:id/lead')
  @Roles('ADMIN')
  async assignLead(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { leadId } = parse(leadSchema, body);
    const { project } = await this.access.project(user, id);
    if (project.leadId === leadId) return { ok: true };
    await this.assertLeadCandidate(leadId);

    await this.prisma.$transaction(async (tx) => {
      await tx.project.update({ where: { id }, data: { leadId } });
      // The previous lead loses access, so any timer they have running in this project is stopped.
      await this.time.stopRunning(project.leadId, { projectId: id }, tx);
      await this.activity.log({ projectId: id, actorId: user.id, entityType: 'project', entityId: id, action: 'lead_changed', details: { from: project.leadId, to: leadId } }, tx);
    });
    this.realtime.revokeProject(project.leadId, id);
    await this.notifications.notify([leadId], {
      type: 'PROJECT_ASSIGNED',
      title: `You are now the Team Lead for ${project.code}`,
      body: project.name,
      link: `/projects/${id}`,
      entityId: id,
    }, user.id);
    return { ok: true };
  }

  @Get('projects/:id/activity')
  async activityLog(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('before') before?: string) {
    await this.access.project(user, id);
    const cursor = before ? new Date(before) : undefined;
    return this.prisma.activityLog.findMany({
      where: { projectId: id, ...(cursor && !Number.isNaN(cursor.getTime()) ? { createdAt: { lt: cursor } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: { actor: { select: { id: true, name: true } } },
    });
  }

  // ---------- Members ----------

  @Post('projects/:id/members')
  async addMembers(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const { project } = await this.access.project(user, id, { manage: true });
    const { userIds } = parse(membersSchema, body);
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, role: true, isActive: true, name: true } });
    const invalid = users.filter((u) => u.role !== 'EMPLOYEE' || !u.isActive);
    if (users.length !== userIds.length || invalid.length) {
      throw new BadRequestException('Only active Employees can be added as project members.');
    }
    const existing = await this.prisma.projectMember.findMany({ where: { projectId: id, userId: { in: userIds } }, select: { userId: true } });
    const existingIds = new Set(existing.map((m) => m.userId));
    const added = userIds.filter((uid) => !existingIds.has(uid));
    if (added.length === 0) return { added: 0 };

    await this.prisma.$transaction(async (tx) => {
      await tx.projectMember.createMany({ data: added.map((userId) => ({ projectId: id, userId })) });
      for (const uid of added) {
        await this.activity.log({ projectId: id, actorId: user.id, entityType: 'member', entityId: uid, action: 'added', details: { name: users.find((u) => u.id === uid)!.name } }, tx);
      }
    });
    await this.notifications.notify(added, {
      type: 'PROJECT_ASSIGNED',
      title: `You were added to ${project.code}`,
      body: project.name,
      link: `/projects/${id}`,
      entityId: id,
    }, user.id);
    for (const uid of added) this.realtime.toUser(uid, 'access:changed', { projectId: id });
    this.realtime.boardChanged(id);
    return { added: added.length };
  }

  @Delete('projects/:id/members/:userId')
  async removeMember(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    const { project } = await this.access.project(user, id, { manage: true });
    const membership = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: id, userId } },
      include: { user: { select: { name: true } } },
    });
    if (!membership) throw new NotFoundException('That person is not a member of this project.');

    const done = await this.access.doneColumnIds([id]);
    const flagged = await this.prisma.$transaction(async (tx) => {
      await tx.projectMember.delete({ where: { projectId_userId: { projectId: id, userId } } });
      // Their open tasks become unassigned and flagged for the Team Lead to reassign.
      const openTasks = await tx.task.findMany({
        where: { projectId: id, assigneeId: userId, deletedAt: null, columnId: { notIn: [...done] } },
        select: { id: true },
      });
      await tx.task.updateMany({ where: { id: { in: openTasks.map((t) => t.id) } }, data: { assigneeId: null, needsAssignee: true } });
      await this.time.stopRunning(userId, { projectId: id }, tx);
      await this.activity.log({ projectId: id, actorId: user.id, entityType: 'member', entityId: userId, action: 'removed', details: { name: membership.user.name, unassignedTasks: openTasks.length } }, tx);
      return openTasks.length;
    });

    this.realtime.revokeProject(userId, id);
    this.realtime.boardChanged(id);
    if (flagged) {
      await this.notifications.notify([project.leadId], {
        type: 'TASK_UNASSIGNED',
        title: `${flagged} task${flagged === 1 ? '' : 's'} in ${project.code} need${flagged === 1 ? 's' : ''} a new assignee`,
        body: `${membership.user.name} was removed from the project.`,
        link: `/projects/${id}/board?needsAssignee=1`,
        entityId: id,
      }, user.id);
    }
    return { unassignedTasks: flagged };
  }

  // ---------- Columns ----------

  @Post('projects/:id/columns')
  async addColumn(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.access.project(user, id, { manage: true });
    const data = parse(columnSchema, body);
    const last = await this.prisma.kanbanColumn.findFirst({ where: { projectId: id }, orderBy: { position: 'desc' } });
    const column = await this.prisma.kanbanColumn.create({
      data: { projectId: id, name: data.name, wipLimit: data.wipLimit ?? null, position: (last?.position ?? -1) + 1 },
    });
    await this.activity.log({ projectId: id, actorId: user.id, entityType: 'column', entityId: column.id, action: 'created', details: { name: column.name } });
    this.realtime.boardChanged(id);
    return column;
  }

  @Patch('columns/:columnId')
  async updateColumn(@CurrentUser() user: AuthUser, @Param('columnId', ParseUUIDPipe) columnId: string, @Body() body: unknown) {
    const column = await this.findColumn(columnId);
    await this.access.project(user, column.projectId, { manage: true });
    const patch = parse(columnUpdateSchema, body);
    const updated = await this.prisma.kanbanColumn.update({ where: { id: columnId }, data: patch });
    await this.activity.log({ projectId: column.projectId, actorId: user.id, entityType: 'column', entityId: columnId, action: 'updated', details: diff(column, patch) as Prisma.InputJsonValue });
    this.realtime.boardChanged(column.projectId);
    return updated;
  }

  @Put('projects/:id/columns/order')
  async reorderColumns(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.access.project(user, id, { manage: true });
    const { columnIds } = parse(orderSchema, body);
    const columns = await this.prisma.kanbanColumn.findMany({ where: { projectId: id }, select: { id: true } });
    const known = new Set(columns.map((c) => c.id));
    if (columnIds.length !== known.size || columnIds.some((cid) => !known.has(cid))) {
      throw new BadRequestException('Column list must contain every column of this project exactly once.');
    }
    await this.prisma.$transaction(columnIds.map((cid, position) => this.prisma.kanbanColumn.update({ where: { id: cid }, data: { position } })));
    await this.activity.log({ projectId: id, actorId: user.id, entityType: 'column', entityId: id, action: 'reordered' });
    this.realtime.boardChanged(id);
    return { ok: true };
  }

  @Delete('columns/:columnId')
  @HttpCode(204)
  async removeColumn(@CurrentUser() user: AuthUser, @Param('columnId', ParseUUIDPipe) columnId: string) {
    const column = await this.findColumn(columnId);
    await this.access.project(user, column.projectId, { manage: true });
    const taskCount = await this.prisma.task.count({ where: { columnId, deletedAt: null } });
    if (taskCount) throw new ConflictException(`Move the ${taskCount} task(s) out of "${column.name}" before removing it.`);
    const columnCount = await this.prisma.kanbanColumn.count({ where: { projectId: column.projectId } });
    if (columnCount <= 1) throw new ConflictException('A board needs at least one column.');
    const deletedTasks = await this.prisma.task.count({ where: { columnId } });
    if (deletedTasks) {
      // Soft-deleted tasks still reference this column; park them in the first remaining column.
      const fallback = await this.prisma.kanbanColumn.findFirstOrThrow({ where: { projectId: column.projectId, id: { not: columnId } }, orderBy: { position: 'asc' } });
      await this.prisma.task.updateMany({ where: { columnId }, data: { columnId: fallback.id } });
    }
    await this.prisma.kanbanColumn.delete({ where: { id: columnId } });
    await this.activity.log({ projectId: column.projectId, actorId: user.id, entityType: 'column', entityId: columnId, action: 'deleted', details: { name: column.name } });
    this.realtime.boardChanged(column.projectId);
  }

  // ---------- helpers ----------

  private async findColumn(columnId: string) {
    const column = await this.prisma.kanbanColumn.findUnique({ where: { id: columnId } });
    if (!column) throw new NotFoundException('Column not found');
    return column;
  }

  private async assertLeadCandidate(userId: string) {
    const lead = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } });
    if (!lead || lead.role !== 'TEAM_LEAD' || !lead.isActive) {
      throw new BadRequestException('The Team Lead must be an active user with the Team Lead role.');
    }
  }
}
