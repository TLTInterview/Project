import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { NotificationType } from '@prisma/client';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { addDays, todayUtc } from '../common/validation';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { SessionService } from '../auth/session.service';

export interface NotifyInput {
  type: NotificationType;
  title: string;
  body?: string;
  link?: string;
  entityId?: string;
}

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
    private readonly access: AccessService,
    private readonly sessions: SessionService,
  ) {}

  /** Creates one notification per recipient, skipping the actor, and pushes a live signal. */
  async notify(userIds: Iterable<string | null | undefined>, input: NotifyInput, actorId?: string) {
    const recipients = [...new Set([...userIds].filter((id): id is string => !!id && id !== actorId))];
    if (recipients.length === 0) return;
    await this.prisma.notification.createMany({
      data: recipients.map((userId) => ({
        userId,
        type: input.type,
        title: input.title,
        body: input.body ?? '',
        link: input.link ?? '',
        entityId: input.entityId ?? null,
      })),
    });
    for (const id of recipients) this.realtime.toUser(id, 'notification:new');
  }

  onModuleInit() {
    // Hourly sweep for due-soon / overdue tasks, plus expired-session cleanup.
    const run = () =>
      this.sweep().catch((err) => this.logger.error('Scheduled sweep failed', err instanceof Error ? err.stack : err));
    setTimeout(run, 30_000).unref();
    this.timer = setInterval(run, 3_600_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async sweep() {
    await this.sessions.purgeExpired();
    const today = todayUtc();
    const tasks = await this.prisma.task.findMany({
      where: {
        deletedAt: null,
        assigneeId: { not: null },
        dueDate: { not: null, lte: addDays(today, 1) },
        project: { deletedAt: null, status: { in: ['PLANNING', 'ACTIVE', 'ON_HOLD'] } },
      },
      select: { id: true, projectId: true, number: true, title: true, dueDate: true, assigneeId: true, columnId: true, project: { select: { code: true } } },
    });
    if (tasks.length === 0) return;
    const done = await this.access.doneColumnIds([...new Set(tasks.map((t) => t.projectId))]);
    const open = tasks.filter((t) => !done.has(t.columnId));

    const existing = await this.prisma.notification.findMany({
      where: { entityId: { in: open.map((t) => t.id) }, type: { in: ['DUE_SOON', 'OVERDUE'] } },
      select: { entityId: true, type: true, userId: true },
    });
    const sent = new Set(existing.map((n) => `${n.entityId}:${n.type}:${n.userId}`));

    let count = 0;
    for (const t of open) {
      const type: NotificationType = t.dueDate! < today ? 'OVERDUE' : 'DUE_SOON';
      if (sent.has(`${t.id}:${type}:${t.assigneeId}`)) continue;
      await this.notify([t.assigneeId], {
        type,
        title: type === 'OVERDUE' ? `Overdue: ${t.project.code}-${t.number}` : `Due soon: ${t.project.code}-${t.number}`,
        body: t.title,
        link: `/projects/${t.projectId}/board?task=${t.id}`,
        entityId: t.id,
      });
      count++;
    }
    if (count) this.logger.log(`Sent ${count} due-date notifications`);
  }
}
