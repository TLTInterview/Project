import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from './auth-user';
import { PrismaService } from './prisma.service';

export interface ProjectAccess {
  project: { id: string; code: string; name: string; leadId: string; status: string };
  isAdmin: boolean;
  isLead: boolean;
  /** Admin, or the project's Team Lead. */
  canManage: boolean;
}

/**
 * Single place for the access rule: an Employee can only reach a project (and anything inside it)
 * if they are a member; a Team Lead only projects they lead; an Admin everything.
 * Non-members get 404 rather than 403 so project existence is not leaked.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  projectScope(user: AuthUser): Prisma.ProjectWhereInput {
    if (user.role === 'ADMIN') return { deletedAt: null };
    if (user.role === 'TEAM_LEAD') return { deletedAt: null, leadId: user.id };
    return { deletedAt: null, members: { some: { userId: user.id } } };
  }

  async project(user: AuthUser, projectId: string, opts: { manage?: boolean } = {}): Promise<ProjectAccess> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, deletedAt: null },
      select: { id: true, code: true, name: true, leadId: true, status: true },
    });
    if (!project) throw new NotFoundException('Project not found');

    const isAdmin = user.role === 'ADMIN';
    const isLead = project.leadId === user.id;
    if (!isAdmin && !isLead) {
      const member = await this.prisma.projectMember.findUnique({
        where: { projectId_userId: { projectId, userId: user.id } },
      });
      if (!member) throw new NotFoundException('Project not found');
    }
    const canManage = isAdmin || isLead;
    if (opts.manage && !canManage) throw new ForbiddenException('Only the Team Lead or an Admin can do this.');
    return { project, isAdmin, isLead, canManage };
  }

  async task(user: AuthUser, taskId: string, opts: { manage?: boolean } = {}) {
    const task = await this.prisma.task.findFirst({ where: { id: taskId, deletedAt: null } });
    if (!task) throw new NotFoundException('Task not found');
    const access = await this.project(user, task.projectId, opts).catch((e) => {
      if (e instanceof NotFoundException) throw new NotFoundException('Task not found');
      throw e;
    });
    return { ...access, task };
  }

  /** The Team Lead and member employees: the only people a task can be assigned to or @mentioned. */
  async projectPeople(projectId: string): Promise<Set<string>> {
    const project = await this.prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { leadId: true, members: { select: { userId: true } } },
    });
    return new Set([project.leadId, ...project.members.map((m) => m.userId)]);
  }

  async assertAssignable(projectId: string, userId: string) {
    const people = await this.projectPeople(projectId);
    if (!people.has(userId)) throw new ForbiddenException('Tasks can only be assigned to members of this project.');
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { isActive: true } });
    if (!user?.isActive) throw new ForbiddenException('That user is deactivated.');
  }

  /** Id of the last column (by position) per project; tasks there count as done. */
  async doneColumnIds(projectIds: string[]): Promise<Set<string>> {
    if (projectIds.length === 0) return new Set();
    const columns = await this.prisma.kanbanColumn.findMany({
      where: { projectId: { in: projectIds } },
      select: { id: true, projectId: true, position: true },
      orderBy: { position: 'asc' },
    });
    const last = new Map<string, string>();
    for (const c of columns) last.set(c.projectId, c.id);
    return new Set(last.values());
  }
}
