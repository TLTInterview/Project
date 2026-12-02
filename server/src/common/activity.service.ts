import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

type Db = PrismaService | Prisma.TransactionClient;

export interface ActivityInput {
  projectId?: string | null;
  actorId: string;
  entityType: 'project' | 'member' | 'column' | 'task' | 'comment' | 'time_entry' | 'user';
  entityId: string;
  action: string;
  details?: Prisma.InputJsonValue;
}

/** Audit trail: who changed what and when. */
@Injectable()
export class ActivityService {
  constructor(private readonly prisma: PrismaService) {}

  async log(input: ActivityInput, db: Db = this.prisma) {
    await db.activityLog.create({
      data: {
        projectId: input.projectId ?? null,
        actorId: input.actorId,
        entityType: input.entityType,
        entityId: input.entityId,
        action: input.action,
        details: input.details ?? {},
      },
    });
  }
}

/** Field-by-field diff for the audit trail. */
export function diff<T extends Record<string, unknown>>(before: T, patch: Partial<T>): Prisma.InputJsonObject {
  const changes: Record<string, { from: Prisma.InputJsonValue | null; to: Prisma.InputJsonValue | null }> = {};
  for (const key of Object.keys(patch) as (keyof T)[]) {
    const a = normalize(before[key]);
    const b = normalize(patch[key]);
    if (JSON.stringify(a) !== JSON.stringify(b)) changes[key as string] = { from: a, to: b };
  }
  return changes;
}

function normalize(v: unknown): Prisma.InputJsonValue | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return (v ?? null) as Prisma.InputJsonValue | null;
}
