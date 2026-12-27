import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ScansService } from './scans.service';

@Controller('scans')
export class ScansController {
  constructor(private readonly scans: ScansService) {}

  @Post()
  create(@Body() body: unknown) {
    return this.scans.createScan(body);
  }

  @Post('compose-prompt')
  composePrompt(@Body() body: unknown) {
    return this.scans.composePrompt(body);
  }

  @Get()
  list(@Query('limit') limit?: string) {
    return this.scans.listScans(Number(limit));
  }

  @Get(':scanId')
  get(@Param('scanId', ParseUUIDPipe) scanId: string) {
    return this.scans.getScan(scanId);
  }

  @Get(':scanId/scenarios')
  scenarios(@Param('scanId', ParseUUIDPipe) scanId: string) {
    return this.scans.getScenarios(scanId);
  }

  @Patch(':scanId/scenarios/:scenarioId')
  review(
    @Param('scanId', ParseUUIDPipe) scanId: string,
    @Param('scenarioId', ParseUUIDPipe) scenarioId: string,
    @Body() body: unknown,
  ) {
    return this.scans.reviewScenario(scanId, scenarioId, body);
  }

  @Post(':scanId/scenarios/approve-ready')
  approveReady(@Param('scanId', ParseUUIDPipe) scanId: string) {
    return this.scans.approveReady(scanId);
  }

  @Post(':scanId/generate')
  generate(@Param('scanId', ParseUUIDPipe) scanId: string) {
    return this.scans.generateProject(scanId);
  }

  @Post(':scanId/cancel')
  cancel(@Param('scanId', ParseUUIDPipe) scanId: string) {
    return this.scans.cancelScan(scanId);
  }

  @Post(':scanId/rescan')
  rescan(@Param('scanId', ParseUUIDPipe) scanId: string) {
    return this.scans.rescanScan(scanId);
  }

  @Delete(':scanId')
  remove(@Param('scanId', ParseUUIDPipe) scanId: string) {
    return this.scans.deleteScan(scanId);
  }
}
