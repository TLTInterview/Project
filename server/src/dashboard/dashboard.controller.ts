import { Controller, Get } from '@nestjs/common';
import { AccessService } from '../common/access.service';
import { AuthUser, CurrentUser } from '../common/auth-user';
import { PrismaService } from '../common/prisma.service';
import { addDays, todayUtc } from '../common/validation';
import { projectHealth, ProjectStatsService } from '../projects/project-stats';

function weekStart(today: Date) {
  return addDays(today, -((today.getUTCDay() + 6) % 7)); // Monday
}

const taskCard = {
  id: true,
  number: true,
  title: true,
  dueDate: true,
  priority: true,
  projectId: true,
  needsAssignee: true,
  project: { select: { code: true, name: true } },
  column: { select: { name: true } },
  assignee: { select: { id: true, name: true } },
} as const;

/** Role-scoped dashboard: Admin sees all projects, Team Lead their own, Employee their projects and tasks. */
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly stats: ProjectStatsService,
  ) {}

  @Get()
  async get(@CurrentUser() user: AuthUser) {
    const today = todayUtc();
    const monday = weekStart(today);
    const projects = await this.prisma.project.findMany({
      where: { ...this.access.projectScope(user), status: { not: 'ARCHIVED' } },
      orderBy: { updatedAt: 'desc' },
      select: { id: true, code: true, name: true, status: true, priority: true, targetEndDate: true, lead: { select: { id: true, name: true } } },
    });
    const ids = projects.map((p) => p.id);
    const stats = await this.stats.forProjects(ids);
    const done = [...(await this.access.doneColumnIds(ids))];
    const projectRows = projects.map((p) => {
      const s = stats.get(p.id)!;
      return { ...p, stats: s, health: projectHealth(p, s) };
    });
    const openWhere = { projectId: { in: ids }, deletedAt: null, columnId: { notIn: done } };

    const health = { ON_TRACK: 0, AT_RISK: 0, DELAYED: 0, DONE: 0 };
    for (const p of projectRows) health[p.health]++;
    const totals = {
      projects: projectRows.length,
      openTasks: projectRows.reduce((n, p) => n + p.stats.open, 0),
      overdueTasks: projectRows.reduce((n, p) => n + p.stats.overdue, 0),
    };

    if (user.role === 'EMPLOYEE') return this.employee(user, { today, monday, projectRows, openWhere, totals });

    const [byStatus, workloadRows, weekRows, overdueTasks] = await Promise.all([
      this.prisma.project.groupBy({ by: ['status'], where: this.access.projectScope(user), _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['assigneeId'], where: openWhere, _count: { _all: true } }),
      this.prisma.timeEntry.groupBy({ by: ['userId'], where: { workDate: { gte: monday }, task: { projectId: { in: ids }, deletedAt: null } }, _sum: { minutes: true } }),
      this.prisma.task.findMany({ where: { ...openWhere, dueDate: { lt: today } }, orderBy: { dueDate: 'asc' }, take: 10, select: taskCard }),
    ]);

    const userIds = [...new Set([...workloadRows.map((w) => w.assigneeId), ...weekRows.map((w) => w.userId)].filter((x): x is string => !!x))];
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, role: true } });
    const workload = users
      .map((u) => ({
        user: u,
        openTasks: workloadRows.find((w) => w.assigneeId === u.id)?._count._all ?? 0,
        minutesThisWeek: weekRows.find((w) => w.userId === u.id)?._sum.minutes ?? 0,
      }))
      .sort((a, b) => b.openTasks - a.openTasks || b.minutesThisWeek - a.minutesThisWeek);
    const unassigned = workloadRows.find((w) => w.assigneeId === null)?._count._all ?? 0;
    const dueSoonTasks = await this.prisma.task.findMany({
      where: { ...openWhere, dueDate: { gte: today, lte: addDays(today, 7) } },
      orderBy: [{ dueDate: 'asc' }, { priority: 'desc' }],
      take: 10,
      select: taskCard,
    });

    // Tasks grouped by column name across the projects in scope.
    const columnRows = await this.prisma.task.groupBy({ by: ['columnId'], where: { projectId: { in: ids }, deletedAt: null }, _count: { _all: true } });
    const columns = await this.prisma.kanbanColumn.findMany({ where: { id: { in: columnRows.map((c) => c.columnId) } }, select: { id: true, name: true, position: true } });
    const byColumn = new Map<string, { name: string; count: number; position: number }>();
    for (const row of columnRows) {
      const col = columns.find((c) => c.id === row.columnId)!;
      const entry = byColumn.get(col.name) ?? { name: col.name, count: 0, position: col.position };
      entry.count += row._count._all;
      entry.position = Math.min(entry.position, col.position);
      byColumn.set(col.name, entry);
    }

    // Logged vs estimate per project.
    const [estimates, logged] = await Promise.all([
      this.prisma.task.groupBy({ by: ['projectId'], where: { projectId: { in: ids }, deletedAt: null }, _sum: { estimateMinutes: true } }),
      this.prisma.$queryRaw<{ projectId: string; minutes: bigint }[]>`
        SELECT t."projectId", COALESCE(SUM(e.minutes), 0) AS minutes
        FROM "TimeEntry" e JOIN "Task" t ON t.id = e."taskId"
        WHERE t."deletedAt" IS NULL AND t."projectId" = ANY(${ids}::uuid[])
        GROUP BY t."projectId"`,
    ]);

    return {
      role: user.role,
      totals: { ...totals, unassignedTasks: unassigned, minutesThisWeek: weekRows.reduce((n, w) => n + (w._sum.minutes ?? 0), 0) },
      health,
      projectsByStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
      overdueProjects: projectRows.filter((p) => p.health === 'DELAYED'),
      projects: projectRows.map((p) => ({
        ...p,
        estimateMinutes: estimates.find((e) => e.projectId === p.id)?._sum.estimateMinutes ?? 0,
        loggedMinutes: Number(logged.find((l) => l.projectId === p.id)?.minutes ?? 0),
      })),
      tasksByStatus: [...byColumn.values()].sort((a, b) => a.position - b.position).map(({ name, count }) => ({ name, count })),
      overdueTasks,
      dueSoonTasks,
      workload,
    };
  }

  private async employee(
    user: AuthUser,
    ctx: { today: Date; monday: Date; projectRows: unknown[]; openWhere: object; totals: object },
  ) {
    const mine = { ...ctx.openWhere, assigneeId: user.id };
    const [openTasks, entries, mentions] = await Promise.all([
      this.prisma.task.findMany({ where: mine, orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { priority: 'desc' }], take: 50, select: taskCard }),
      this.prisma.timeEntry.findMany({
        where: { userId: user.id, workDate: { gte: ctx.monday }, task: { deletedAt: null, project: this.access.projectScope(user) } },
        select: { workDate: true, minutes: true },
      }),
      this.prisma.notification.findMany({ where: { userId: user.id, type: { in: ['MENTION', 'COMMENT'] } }, orderBy: { createdAt: 'desc' }, take: 8 }),
    ]);
    const days = Array.from({ length: 7 }, (_, i) => {
      const day = addDays(ctx.monday, i);
      const key = day.toISOString().slice(0, 10);
      return { date: key, minutes: entries.filter((e) => e.workDate.toISOString().slice(0, 10) === key).reduce((n, e) => n + e.minutes, 0) };
    });
    const soon = addDays(ctx.today, 7);
    return {
      role: user.role,
      totals: ctx.totals,
      projects: ctx.projectRows,
      openTasks,
      overdue: openTasks.filter((t) => t.dueDate && t.dueDate < ctx.today),
      dueSoon: openTasks.filter((t) => t.dueDate && t.dueDate >= ctx.today && t.dueDate <= soon),
      mentions,
      week: { days, minutes: days.reduce((n, d) => n + d.minutes, 0) },
    };
  }
}
