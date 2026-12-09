import { Controller, Get, Param, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ScansService } from './scans.service';

@Controller()
export class ProjectsController {
  constructor(private readonly scans: ScansService) {}

  @Post('projects/:projectId/execute')
  execute(@Param('projectId') projectId: string) {
    return this.scans.startExecution(projectId);
  }

  @Get('projects/:projectId/download')
  async download(@Param('projectId') projectId: string, @Res() response: Response) {
    const file = await this.scans.downloadProject(projectId);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.type('application/zip');
    response.download(file.absolutePath, file.filename);
  }

  @Get('executions/:executionId/report')
  async report(@Param('executionId') executionId: string, @Res() response: Response) {
    const file = await this.scans.downloadExecutionReport(executionId);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.type('application/zip');
    response.download(file.absolutePath, file.filename);
  }

  @Get('executions/:executionId')
  execution(@Param('executionId') executionId: string) {
    return this.scans.getExecution(executionId);
  }
}
