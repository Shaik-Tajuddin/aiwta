import { Controller, Get, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import type { Response } from 'express';
import { promises as fs } from 'node:fs';
import { ScansService } from './scans.service';

@Controller()
export class ProjectsController {
  constructor(private readonly scans: ScansService) {}

  @Post('projects/:projectId/execute')
  execute(@Param('projectId', ParseUUIDPipe) projectId: string) {
    return this.scans.startExecution(projectId);
  }

  @Get('projects/:projectId/download')
  async download(@Param('projectId', ParseUUIDPipe) projectId: string, @Res() response: Response) {
    const file = await this.scans.downloadProject(projectId);
    await this.sendLocalFile(response, file.absolutePath, file.filename);
  }

  @Get('executions/:executionId/report')
  async report(
    @Param('executionId', ParseUUIDPipe) executionId: string,
    @Res() response: Response,
  ) {
    const file = await this.scans.downloadExecutionReport(executionId);
    await this.sendLocalFile(response, file.absolutePath, file.filename);
  }

  @Get('executions/:executionId')
  execution(@Param('executionId', ParseUUIDPipe) executionId: string) {
    return this.scans.getExecution(executionId);
  }

  private async sendLocalFile(response: Response, absolutePath: string, filename: string) {
    // Express download/sendFile breaks on Windows paths that contain spaces.
    const bytes = await fs.readFile(absolutePath);
    response.setHeader('Content-Type', 'application/zip');
    response.setHeader('Content-Length', String(bytes.length));
    response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.end(bytes);
  }
}
