import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { resolveProvider } from '@aiwta/ai-provider';
import { prisma } from '@aiwta/database';
import { QueueService } from './queue.service';

@Controller('health')
export class HealthController {
  constructor(private readonly queues: QueueService) {}

  @Get()
  async check() {
    try {
      await prisma.$queryRaw`SELECT 1`;
      const queue = await this.queues.health();
      return {
        status: 'ok',
        database: 'ok',
        ...queue,
        scenarioProvider: resolveProvider(),
        timestamp: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException({
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'PostgreSQL or Redis is not ready. Start local infrastructure and retry.',
      });
    }
  }
}
