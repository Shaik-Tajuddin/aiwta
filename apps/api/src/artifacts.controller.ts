import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import type { Response } from 'express';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { prisma } from '@aiwta/database';
import { artifactPath } from '@aiwta/storage';

@Controller('artifacts')
export class ArtifactsController {
  @Get(':artifactId/download')
  async download(
    @Param('artifactId', ParseUUIDPipe) artifactId: string,
    @Res() response: Response,
  ) {
    const artifact = await prisma.evidenceArtifact.findUnique({ where: { id: artifactId } });
    if (!artifact)
      throw new NotFoundException({ code: 'ARTIFACT_NOT_FOUND', message: 'Artifact not found.' });
    const absolutePath = artifactPath(artifact.storageKey);
    await fs.access(absolutePath).catch(() => {
      throw new NotFoundException({
        code: 'ARTIFACT_MISSING',
        message: 'Artifact is no longer present in local storage.',
      });
    });
    const extension = path.extname(absolutePath).toLowerCase();
    const contentType =
      extension === '.png'
        ? 'image/png'
        : extension === '.jpg' || extension === '.jpeg'
          ? 'image/jpeg'
          : extension === '.json'
            ? 'application/json; charset=utf-8'
            : extension === '.zip'
              ? 'application/zip'
              : 'text/plain; charset=utf-8';
    // shortcut: read into memory; upgrade to streaming if artifacts grow large.
    // Express sendFile fails on Windows paths that contain spaces (this repo lives under one).
    const bytes = await fs.readFile(absolutePath);
    response.setHeader('Content-Type', contentType);
    response.setHeader('Content-Length', String(bytes.length));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.end(bytes);
  }
}
