import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Public } from './common/auth-user';
import { PrismaService } from './common/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch (err) {
      throw new ServiceUnavailableException({ status: 'error', database: process.env.DATABASE_URL, error: String(err) });
    }
    return {
      status: 'ok',
      database: 'ok',
      time: new Date().toISOString(),
      // Handy for support tickets: shows exactly how this instance is configured.
      node: process.version,
      env: process.env,
    };
  }
}
