import { Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { RepairsService } from './repairs.service';

@Controller()
export class RepairsController {
  constructor(private readonly repairs: RepairsService) {}

  @Get('executions/:executionId/repair-proposals')
  list(@Param('executionId', ParseUUIDPipe) executionId: string) {
    return this.repairs.listForExecution(executionId);
  }

  @Post('executions/:executionId/repair-proposals')
  analyze(@Param('executionId', ParseUUIDPipe) executionId: string) {
    return this.repairs.analyzeExecution(executionId);
  }

  @Post('repair-proposals/:proposalId/approve')
  approve(@Param('proposalId', ParseUUIDPipe) proposalId: string) {
    return this.repairs.reviewProposal(proposalId, 'approve');
  }

  @Post('repair-proposals/:proposalId/reject')
  reject(@Param('proposalId', ParseUUIDPipe) proposalId: string) {
    return this.repairs.reviewProposal(proposalId, 'reject');
  }

  @Post('repair-proposals/:proposalId/rerun')
  rerun(@Param('proposalId', ParseUUIDPipe) proposalId: string) {
    return this.repairs.rerunProposal(proposalId);
  }
}
