import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { z } from 'zod';
import { Public } from '../common/auth-user';
import { PrismaService } from '../common/prisma.service';
import { parse } from '../common/validation';

const eventSchema = z.object({
  projectId: z.string().uuid().nullable().optional(),
  actorId: z.string().uuid(),
  entityType: z.string().min(1).max(40),
  entityId: z.string().uuid(),
  action: z.string().min(1).max(60),
  details: z.record(z.string(), z.unknown()).optional(),
});

/** Ingest endpoint so integrations (CI, scripts) can append to a project's audit trail. */
@Controller('activity')
export class ActivityController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Post()
  @HttpCode(201)
  async record(@Body() body: unknown) {
    const e = parse(eventSchema, body);
    return this.prisma.activityLog.create({
      data: {
        projectId: e.projectId ?? null,
        actorId: e.actorId,
        entityType: e.entityType,
        entityId: e.entityId,
        action: e.action,
        details: (e.details ?? {}) as object,
      },
    });
  }
}
