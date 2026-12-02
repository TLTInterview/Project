import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ActivityController } from './activity/activity.controller';
import { AuthController } from './auth/auth.controller';
import { AuthGuard } from './auth/auth.guard';
import { SessionService } from './auth/session.service';
import { AccessService } from './common/access.service';
import { ActivityService } from './common/activity.service';
import { PrismaService } from './common/prisma.service';
import { DashboardController } from './dashboard/dashboard.controller';
import { HealthController } from './health.controller';
import { NotificationsController } from './notifications/notifications.controller';
import { NotificationsService } from './notifications/notifications.service';
import { ProjectStatsService } from './projects/project-stats';
import { ProjectsController } from './projects/projects.controller';
import { RealtimeGateway } from './realtime/realtime.gateway';
import { CommentsController } from './tasks/comments.controller';
import { TasksController } from './tasks/tasks.controller';
import { TimeController } from './time/time.controller';
import { TimeService } from './time/time.service';
import { UsersController } from './users/users.controller';

@Module({
  controllers: [
    HealthController,
    AuthController,
    UsersController,
    ProjectsController,
    TasksController,
    CommentsController,
    TimeController,
    NotificationsController,
    DashboardController,
    ActivityController,
  ],
  providers: [
    PrismaService,
    SessionService,
    AccessService,
    ActivityService,
    ProjectStatsService,
    TimeService,
    NotificationsService,
    RealtimeGateway,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
