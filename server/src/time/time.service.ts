import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';

type Db = PrismaService | Prisma.TransactionClient;

export function minutesBetween(start: Date, end: Date) {
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / 60_000));
}

@Injectable()
export class TimeService {
  constructor(private readonly prisma: PrismaService) {}

  /** Stops a user's running timer(s), optionally only those on tasks in one project (used when access is revoked). */
  async stopRunning(userId: string, opts: { projectId?: string; endedAt?: Date } = {}, db: Db = this.prisma) {
    const running = await db.timeEntry.findMany({
      where: { userId, isRunning: true, ...(opts.projectId ? { task: { projectId: opts.projectId } } : {}) },
    });
    const endedAt = opts.endedAt ?? new Date();
    for (const entry of running) {
      await db.timeEntry.update({
        where: { id: entry.id },
        data: { isRunning: false, endedAt, minutes: minutesBetween(entry.startedAt!, endedAt) },
      });
    }
    return running.length;
  }
}
