import { Module } from '@nestjs/common';
import { ArtifactsController } from './artifacts.controller';
import { HealthController } from './health.controller';
import { ProjectsController } from './projects.controller';
import { RepairsController } from './repairs.controller';
import { RepairsService } from './repairs.service';
import { QueueService } from './queue.service';
import { ScansController } from './scans.controller';
import { ScansService } from './scans.service';

@Module({
  controllers: [
    HealthController,
    ScansController,
    ProjectsController,
    ArtifactsController,
    RepairsController,
  ],
  providers: [QueueService, ScansService, RepairsService],
})
export class AppModule {}
