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
} from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../common/access.service';
import { ActivityService } from '../common/activity.service';
import { AuthUser, CurrentUser } from '../common/auth-user';
import { PrismaService } from '../common/prisma.service';
import { parse } from '../common/validation';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

/** Mentions are stored inline as @[Display Name](user-uuid). */
const MENTION = /@\[([^\]]{1,120})\]\(([0-9a-fA-F-]{36})\)/g;

const createSchema = z.object({ body: z.string().trim().min(1).max(10_000), parentId: z.string().uuid().nullable().optional() });
const editSchema = z.object({ body: z.string().trim().min(1).max(10_000) });

@Controller()
export class CommentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
  ) {}

  @Get('tasks/:id/comments')
  async list(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) taskId: string) {
    await this.access.task(user, taskId);
    const comments = await this.prisma.taskComment.findMany({
      where: { taskId },
      orderBy: { createdAt: 'asc' },
      include: { author: { select: { id: true, name: true, isActive: true } } },
    });
    // Deleted comments stay as placeholders only if they still have replies.
    const parentsWithReplies = new Set(comments.filter((c) => c.parentId && !c.deletedAt).map((c) => c.parentId));
    return comments
      .filter((c) => !c.deletedAt || parentsWithReplies.has(c.id))
      .map((c) => (c.deletedAt ? { ...c, body: '' } : c));
  }

  @Post('tasks/:id/comments')
  async create(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) taskId: string, @Body() body: unknown) {
    const { task, project } = await this.access.task(user, taskId);
    const data = parse(createSchema, body);
    if (data.parentId) {
      const parent = await this.prisma.taskComment.findFirst({ where: { id: data.parentId, taskId, deletedAt: null } });
      if (!parent) throw new BadRequestException('The comment you are replying to no longer exists.');
      if (parent.parentId) data.parentId = parent.parentId; // keep threads one level deep
    }

    const comment = await this.prisma.taskComment.create({
      data: { taskId, authorId: user.id, body: data.body, parentId: data.parentId ?? null },
      include: { author: { select: { id: true, name: true, isActive: true } } },
    });
    await this.activity.log({ projectId: task.projectId, actorId: user.id, entityType: 'comment', entityId: comment.id, action: 'created', details: { taskId } });

    const people = await this.access.projectPeople(task.projectId);
    const mentioned = new Set([...data.body.matchAll(MENTION)].map((m) => m[2].toLowerCase()).filter((id) => people.has(id)));
    const ref = `${project.code}-${task.number}`;
    const link = `/projects/${task.projectId}/board?task=${taskId}`;
    const preview = data.body.replace(MENTION, '@$1').slice(0, 160);

    await this.notifications.notify(mentioned, { type: 'MENTION', title: `${user.name} mentioned you on ${ref}`, body: preview, link, entityId: taskId }, user.id);
    const watchers = [task.assigneeId, task.reporterId].filter((id): id is string => !!id && !mentioned.has(id) && people.has(id));
    await this.notifications.notify(watchers, { type: 'COMMENT', title: `New comment on ${ref}`, body: `${user.name}: ${preview}`, link, entityId: taskId }, user.id);

    this.realtime.toProject(task.projectId, 'comments:changed', { taskId });
    return comment;
  }

  @Patch('comments/:id')
  async edit(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const comment = await this.ownComment(user, id);
    const data = parse(editSchema, body);
    const updated = await this.prisma.taskComment.update({ where: { id }, data: { body: data.body, editedAt: new Date() } });
    this.realtime.toProject(comment.task.projectId, 'comments:changed', { taskId: comment.taskId });
    return updated;
  }

  @Delete('comments/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const comment = await this.ownComment(user, id);
    await this.prisma.taskComment.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.activity.log({ projectId: comment.task.projectId, actorId: user.id, entityType: 'comment', entityId: id, action: 'deleted', details: { taskId: comment.taskId } });
    this.realtime.toProject(comment.task.projectId, 'comments:changed', { taskId: comment.taskId });
  }

  private async ownComment(user: AuthUser, id: string) {
    const comment = await this.prisma.taskComment.findFirst({ where: { id, deletedAt: null }, include: { task: { select: { projectId: true } } } });
    if (!comment) throw new NotFoundException('Comment not found');
    await this.access.task(user, comment.taskId);
    if (comment.authorId !== user.id) throw new ForbiddenException('You can only edit or delete your own comments.');
    return comment;
  }
}
