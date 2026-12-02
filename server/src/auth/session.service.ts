import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config';
import { AuthUser } from '../common/auth-user';
import { PrismaService } from '../common/prisma.service';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + config.sessionMaxHours * 3_600_000);
    await this.prisma.session.create({ data: { id: hashToken(token), userId, expiresAt } });
    return { token, expiresAt };
  }

  /** Returns the user for a valid session, sliding the idle window; null if expired, idle, or user deactivated. */
  async validate(token: string): Promise<AuthUser | null> {
    const id = hashToken(token);
    const session = await this.prisma.session.findUnique({ where: { id }, include: { user: true } });
    if (!session) return null;
    const now = Date.now();
    const idleLimit = session.lastSeenAt.getTime() + config.sessionIdleMinutes * 60_000;
    if (session.expiresAt.getTime() < now || idleLimit < now || !session.user.isActive) {
      await this.prisma.session.deleteMany({ where: { id } });
      return null;
    }
    // Throttle writes: only bump lastSeenAt once a minute.
    if (now - session.lastSeenAt.getTime() > 60_000) {
      await this.prisma.session.update({ where: { id }, data: { lastSeenAt: new Date(now) } });
    }
    const { user } = session;
    return { id: user.id, email: user.email, name: user.name, role: user.role, mustChangePassword: user.mustChangePassword };
  }

  async destroy(token: string) {
    await this.prisma.session.deleteMany({ where: { id: hashToken(token) } });
  }

  async destroyAllForUser(userId: string, exceptToken?: string) {
    await this.prisma.session.deleteMany({
      where: { userId, ...(exceptToken ? { id: { not: hashToken(exceptToken) } } : {}) },
    });
  }

  async purgeExpired() {
    const idleCutoff = new Date(Date.now() - config.sessionIdleMinutes * 60_000);
    await this.prisma.session.deleteMany({
      where: { OR: [{ expiresAt: { lt: new Date() } }, { lastSeenAt: { lt: idleCutoff } }] },
    });
  }
}
