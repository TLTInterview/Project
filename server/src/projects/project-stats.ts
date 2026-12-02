import { Injectable } from '@nestjs/common';
import { ProjectStatus } from '@prisma/client';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { addDays, todayUtc } from '../common/validation';

export interface ProjectStats {
  total: number;
  done: number;
  open: number;
  overdue: number;
  progress: number;
}

export type Health = 'ON_TRACK' | 'AT_RISK' | 'DELAYED' | 'DONE';

@Injectable()
export class ProjectStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  async forProjects(projectIds: string[]): Promise<Map<string, ProjectStats>> {
    const result = new Map<string, ProjectStats>();
    for (const id of projectIds) result.set(id, { total: 0, done: 0, open: 0, overdue: 0, progress: 0 });
    if (projectIds.length === 0) return result;

    const done = await this.access.doneColumnIds(projectIds);
    const [byColumn, overdueByColumn] = await Promise.all([
      this.prisma.task.groupBy({
        by: ['projectId', 'columnId'],
        where: { projectId: { in: projectIds }, deletedAt: null },
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ['projectId', 'columnId'],
        where: { projectId: { in: projectIds }, deletedAt: null, dueDate: { lt: todayUtc() } },
        _count: { _all: true },
      }),
    ]);
    for (const row of byColumn) {
      const s = result.get(row.projectId)!;
      s.total += row._count._all;
      if (done.has(row.columnId)) s.done += row._count._all;
    }
    for (const row of overdueByColumn) {
      if (!done.has(row.columnId)) result.get(row.projectId)!.overdue += row._count._all;
    }
    for (const s of result.values()) {
      s.open = s.total - s.done;
      s.progress = s.total ? Math.round((s.done / s.total) * 100) : 0;
    }
    return result;
  }
}

/** On Track / At Risk / Delayed, derived from dates and task progress. */
export function projectHealth(
  project: { status: ProjectStatus; targetEndDate: Date | null },
  stats: ProjectStats,
): Health {
  if (project.status === 'COMPLETED' || project.status === 'ARCHIVED') return 'DONE';
  const today = todayUtc();
  if (project.targetEndDate && project.targetEndDate < today && stats.open > 0) return 'DELAYED';
  const closeToEnd = project.targetEndDate && project.targetEndDate <= addDays(today, 14);
  if (stats.overdue > 0 || (closeToEnd && stats.progress < 70)) return 'AT_RISK';
  return 'ON_TRACK';
}
