import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID, createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  FailureCategorySchema,
  RepairPatchSchema,
  TestScenarioSchema,
  isExecutableScenario,
  redactSensitiveText,
} from '@aiwta/contracts';
import { prisma } from '@aiwta/database';
import { classifyExecutionFailure, explicitAssertionTimeoutMs } from '@aiwta/scenario-engine';
import { artifactPath, projectPath } from '@aiwta/storage';
import { zipProject } from '@aiwta/code-generator';
import { QueueService } from './queue.service';

const ExecutionFieldsSchema = TestScenarioSchema.pick({
  risk: true,
  evidenceClass: true,
  steps: true,
}).strip();

const scenarioIdFromTestKey = (testKey: string) =>
  testKey.match(
    /\[([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\]$/i,
  )?.[1];

function errorText(value: unknown): string {
  if (typeof value === 'string') return redactSensitiveText(value).slice(0, 8000);
  if (!value || typeof value !== 'object') return '';
  const record = value as { message?: unknown; stack?: unknown };
  const message = typeof record.message === 'string' ? record.message : '';
  const stack = typeof record.stack === 'string' ? record.stack : '';
  return redactSensitiveText(`${message}\n${stack}`).slice(0, 8000);
}

function proposalDto(proposal: {
  id: string;
  testRunId: string;
  testResultId: string;
  sourceProjectId: string;
  appliedProjectId: string | null;
  rerunId: string | null;
  testKey: string;
  projectName: string;
  failureCategory: string;
  status: string;
  attempt: number;
  reason: string;
  evidenceIds: unknown;
  patch: unknown;
  createdAt: Date;
  reviewedAt: Date | null;
  rerunCompletedAt: Date | null;
  rerun?: { id: string; status: string } | null;
}) {
  const category = FailureCategorySchema.safeParse(proposal.failureCategory);
  const patch = RepairPatchSchema.safeParse(proposal.patch);
  return {
    id: proposal.id,
    testRunId: proposal.testRunId,
    testResultId: proposal.testResultId,
    sourceProjectId: proposal.sourceProjectId,
    appliedProjectId: proposal.appliedProjectId,
    rerunId: proposal.rerunId,
    rerunStatus: proposal.rerun?.status ?? null,
    testKey: proposal.testKey,
    projectName: proposal.projectName,
    failureCategory: category.success ? category.data : 'UNKNOWN',
    status: proposal.status,
    attempt: proposal.attempt,
    reason: proposal.reason,
    evidenceIds: Array.isArray(proposal.evidenceIds)
      ? proposal.evidenceIds.filter((item): item is string => typeof item === 'string')
      : [],
    patch: patch.success ? patch.data : null,
    createdAt: proposal.createdAt.toISOString(),
    reviewedAt: proposal.reviewedAt?.toISOString() ?? null,
    rerunCompletedAt: proposal.rerunCompletedAt?.toISOString() ?? null,
  };
}

function maxRepairAttempts(): number {
  const configured = Number(process.env.MAX_REPAIR_ATTEMPTS ?? '2');
  return Number.isFinite(configured) ? Math.max(0, Math.min(2, Math.floor(configured))) : 2;
}

const notReviewable = () =>
  new BadRequestException({
    code: 'REPAIR_PROPOSAL_NOT_REVIEWABLE',
    message: 'Only a pending, bounded repair proposal can be approved or rejected.',
  });

@Injectable()
export class RepairsService {
  constructor(private readonly queues: QueueService) {}

  async listForExecution(executionId: string) {
    const run = await prisma.testRun.findUnique({ where: { id: executionId } });
    if (!run)
      throw new NotFoundException({ code: 'EXECUTION_NOT_FOUND', message: 'Test run not found.' });
    const proposals = await prisma.repairProposal.findMany({
      where: { testRunId: executionId },
      orderBy: { createdAt: 'desc' },
      include: { rerun: { select: { id: true, status: true } } },
    });
    return proposals.map(proposalDto);
  }

  async analyzeExecution(executionId: string) {
    const run = await prisma.testRun.findUnique({
      where: { id: executionId },
      include: { results: true, project: { select: { id: true, scanId: true } } },
    });
    if (!run)
      throw new NotFoundException({ code: 'EXECUTION_NOT_FOUND', message: 'Test run not found.' });
    if (!['COMPLETED', 'COMPLETED_WITH_ISSUES', 'FAILED'].includes(run.status)) {
      throw new BadRequestException({
        code: 'EXECUTION_NOT_FINISHED',
        message: 'Wait for this execution to finish before diagnosing failures.',
      });
    }
    const failedResults = run.results.filter((result) => result.outcome === 'failed');
    if (!failedResults.length)
      throw new BadRequestException({
        code: 'NO_FAILED_TESTS',
        message: 'This execution has no failed test results to diagnose.',
      });

    const scanProjects = await prisma.generatedProject.findMany({
      where: { scanId: run.project.scanId },
      select: { id: true },
    });
    const maxAttempts = maxRepairAttempts();
    for (const result of failedResults) {
      const existing = await prisma.repairProposal.findFirst({
        where: { testRunId: run.id, testResultId: result.id },
      });
      if (existing) continue;

      const error = errorText(result.error);
      const failureCategory = classifyExecutionFailure(error);
      const observedAssertionTimeoutMs = explicitAssertionTimeoutMs(error);
      const scenarioId = scenarioIdFromTestKey(result.testKey);
      const scenario = scenarioId
        ? await prisma.testScenario.findFirst({
            where: { id: scenarioId, scanId: run.project.scanId },
          })
        : null;
      const evidenceIds = Array.isArray(scenario?.evidenceIds)
        ? scenario.evidenceIds.filter((item): item is string => typeof item === 'string')
        : [];
      const fields = ExecutionFieldsSchema.safeParse(scenario);
      const attempt =
        (await prisma.repairProposal.count({
          where: {
            sourceProjectId: { in: scanProjects.map((project) => project.id) },
            testKey: scenarioId ? { endsWith: `[${scenarioId}]` } : result.testKey,
            projectName: result.projectName,
          },
        })) + 1;
      let status = 'NEEDS_REVIEW';
      let patch: { type: 'increase_assertion_timeout'; fromMs: number; toMs: number } | undefined;
      let reason =
        'No deterministic code repair is safe for this failure category. Review the report, captured evidence, and target behavior before changing the test.';

      if (attempt > maxAttempts || maxAttempts === 0) {
        status = 'BUDGET_EXHAUSTED';
        reason = 'The configured repair-attempt budget is exhausted. No patch was generated.';
      } else if (
        failureCategory === 'LOCATOR_NOT_FOUND' &&
        fields.success &&
        isExecutableScenario(fields.data) &&
        scenario?.reviewStatus === 'approved' &&
        evidenceIds.length > 0 &&
        observedAssertionTimeoutMs !== null
      ) {
        const configPath = path.join(projectPath(run.project.id), 'playwright.config.ts');
        const source = await fs.readFile(configPath, 'utf8').catch(() => '');
        const timeout = source.match(/expect:\s*\{\s*timeout:\s*(\d+)\s*\}/);
        const currentMs = timeout ? Number(timeout[1]) : NaN;
        if (
          Number.isInteger(currentMs) &&
          currentMs === observedAssertionTimeoutMs &&
          currentMs >= 1000 &&
          currentMs < 15000
        ) {
          patch = {
            type: 'increase_assertion_timeout',
            fromMs: currentMs,
            toMs: Math.min(currentMs + 5000, 15000),
          };
          status = 'PROPOSED';
          reason = `The failed assertion timed out while waiting for an approved, evidence-backed locator. This proposal changes only the assertion wait from ${patch.fromMs} ms to ${patch.toMs} ms; the locator and expected value remain unchanged.`;
        } else {
          reason =
            'The assertion timeout is already at the safe upper bound or the generated config could not be verified. Inspect the report and captured evidence; no patch was generated.';
        }
      } else if (failureCategory === 'LOCATOR_AMBIGUOUS') {
        reason =
          'The locator matched multiple elements. Choosing one would require new distinguishing evidence; the system will not guess or weaken the assertion.';
      } else if (failureCategory === 'ASSERTION_MISMATCH') {
        reason =
          'The observed result differs from the expected value. This may be an application behavior change; expected business behavior will not be rewritten automatically.';
      } else if (!scenario || scenario.reviewStatus !== 'approved' || evidenceIds.length === 0) {
        reason =
          'The failed test could not be tied to an approved scenario with stored evidence. No code patch is eligible.';
      }

      await prisma.repairProposal.create({
        data: {
          testRunId: run.id,
          testResultId: result.id,
          sourceProjectId: run.project.id,
          testKey: result.testKey.slice(0, 180),
          projectName: result.projectName.slice(0, 60),
          failureCategory,
          status,
          attempt,
          reason,
          evidenceIds,
          ...(patch ? { patch } : {}),
        },
      });
    }
    return this.listForExecution(executionId);
  }

  async reviewProposal(proposalId: string, action: 'approve' | 'reject') {
    const proposal = await prisma.repairProposal.findUnique({
      where: { id: proposalId },
      include: {
        sourceProject: true,
        testRun: { select: { id: true, project: { select: { scanId: true } } } },
      },
    });
    if (!proposal)
      throw new NotFoundException({
        code: 'REPAIR_PROPOSAL_NOT_FOUND',
        message: 'Repair proposal not found.',
      });
    if (proposal.status !== 'PROPOSED') throw notReviewable();
    if (action === 'reject') {
      const claimed = await prisma.repairProposal.updateMany({
        where: { id: proposalId, status: 'PROPOSED' },
        data: { status: 'REJECTED', reviewedAt: new Date() },
      });
      if (claimed.count === 0) throw notReviewable();
      const rejected = await prisma.repairProposal.findUniqueOrThrow({
        where: { id: proposalId },
        include: { rerun: { select: { id: true, status: true } } },
      });
      return proposalDto(rejected);
    }

    const patch = RepairPatchSchema.safeParse(proposal.patch);
    if (!patch.success || patch.data.type !== 'increase_assertion_timeout') {
      throw new BadRequestException({
        code: 'REPAIR_PATCH_UNSUPPORTED',
        message: 'This proposal does not contain an approved deterministic patch type.',
      });
    }
    const sourceDirectory = projectPath(proposal.sourceProject.id);
    const sourceConfig = await fs
      .readFile(path.join(sourceDirectory, 'playwright.config.ts'), 'utf8')
      .catch(() => '');
    const sourceMatch = sourceConfig.match(/expect:\s*\{\s*timeout:\s*(\d+)\s*\}/);
    if (
      !sourceMatch ||
      Number(sourceMatch[1]) !== patch.data.fromMs ||
      patch.data.toMs <= patch.data.fromMs ||
      patch.data.toMs > 15000
    ) {
      throw new BadRequestException({
        code: 'REPAIR_PATCH_STALE',
        message:
          'The generated config no longer matches this proposal. Generate a fresh diagnosis before applying a repair.',
      });
    }

    const projectId = randomUUID();
    const destination = projectPath(projectId);
    const excluded = new Set([
      'node_modules',
      'reports',
      'test-results',
      'playwright-report',
      'package-lock.json',
      'npm-shrinkwrap.json',
      '.env',
      '.env.local',
    ]);
    let archivePath = '';
    try {
      await fs.cp(sourceDirectory, destination, {
        recursive: true,
        filter: (source) => {
          const relative = path.relative(sourceDirectory, source);
          if (!relative) return true;
          return !relative
            .split(path.sep)
            .some((part) => excluded.has(part) || part.startsWith('.aiwta-run-'));
        },
      });
      const configPath = path.join(destination, 'playwright.config.ts');
      const config = await fs.readFile(configPath, 'utf8');
      const match = config.match(/expect:\s*\{\s*timeout:\s*(\d+)\s*\}/);
      if (!match || Number(match[1]) !== patch.data.fromMs)
        throw new BadRequestException({
          code: 'REPAIR_PATCH_STALE',
          message: 'The cloned project config no longer matches this repair proposal.',
        });
      await fs.writeFile(
        configPath,
        config.replace(match[0], `expect: { timeout: ${patch.data.toMs} }`),
        'utf8',
      );

      const latest = await prisma.generatedProject.findFirst({
        where: { scanId: proposal.sourceProject.scanId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      const version = (latest?.version ?? 0) + 1;
      const zipKey = `${proposal.sourceProject.scanId}/${projectId}-project.zip`;
      archivePath = artifactPath(zipKey);
      await zipProject(destination, archivePath);
      const zipBytes = await fs.readFile(archivePath);
      const originalManifest =
        proposal.sourceProject.manifest &&
        typeof proposal.sourceProject.manifest === 'object' &&
        !Array.isArray(proposal.sourceProject.manifest)
          ? (proposal.sourceProject.manifest as Record<string, unknown>)
          : {};
      const history = Array.isArray(originalManifest.repairHistory)
        ? originalManifest.repairHistory
        : [];
      const manifest = {
        ...originalManifest,
        repairHistory: [
          ...history,
          {
            proposalId: proposal.id,
            attempt: proposal.attempt,
            sourceProjectId: proposal.sourceProject.id,
            patch: patch.data,
            evidenceIds: proposal.evidenceIds,
          },
        ],
      };
      const { appliedProject, updated } = await prisma.$transaction(async (transaction) => {
        // Claim it first: a second review waits here, then finds it taken.
        const claimed = await transaction.repairProposal.updateMany({
          where: { id: proposal.id, status: 'PROPOSED' },
          data: { status: 'APPLIED', reviewedAt: new Date() },
        });
        if (claimed.count === 0) throw notReviewable();
        const created = await transaction.generatedProject.create({
          data: {
            id: projectId,
            scanId: proposal.sourceProject.scanId,
            version,
            status: 'READY',
            projectPath: projectId,
            zipPath: zipKey,
            manifest,
          },
        });
        await transaction.evidenceArtifact.create({
          data: {
            scanId: proposal.sourceProject.scanId,
            type: 'project_zip',
            storageKey: zipKey,
            sha256: createHash('sha256').update(zipBytes).digest('hex'),
            metadata: { projectId, repairProposalId: proposal.id, bytes: zipBytes.length },
          },
        });
        const reviewed = await transaction.repairProposal.update({
          where: { id: proposal.id },
          data: { appliedProjectId: created.id },
          include: { rerun: { select: { id: true, status: true } } },
        });
        return { appliedProject: created, updated: reviewed };
      });
      await prisma.scan
        .update({
          where: { id: proposal.sourceProject.scanId },
          data: { status: 'PROJECT_READY', currentStage: 'PROJECT_READY' },
        })
        .catch(() => undefined);
      await prisma.scanStageEvent
        .create({
          data: {
            scanId: proposal.sourceProject.scanId,
            stage: 'REPAIR_APPLIED',
            status: 'INFO',
            message: `Applied reviewed timeout-only repair proposal ${proposal.id} to a new project version; original project preserved.`,
            metadata: {
              proposalId: proposal.id,
              sourceProjectId: proposal.sourceProject.id,
              appliedProjectId: appliedProject.id,
              attempt: proposal.attempt,
            },
          },
        })
        .catch(() => undefined);
      return {
        ...proposalDto(updated),
        project: {
          id: appliedProject.id,
          version: appliedProject.version,
          zipUrl: `/api/v1/projects/${appliedProject.id}/download`,
        },
      };
    } catch (error) {
      await fs.rm(destination, { recursive: true, force: true }).catch(() => undefined);
      if (archivePath) await fs.rm(archivePath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  async rerunProposal(proposalId: string) {
    const proposal = await prisma.repairProposal.findUnique({
      where: { id: proposalId },
      include: { appliedProject: { select: { id: true, scanId: true, status: true } } },
    });
    if (!proposal)
      throw new NotFoundException({
        code: 'REPAIR_PROPOSAL_NOT_FOUND',
        message: 'Repair proposal not found.',
      });
    if (proposal.status !== 'APPLIED' || !proposal.appliedProject) {
      throw new BadRequestException({
        code: 'REPAIR_NOT_APPLIED',
        message: 'Approve and apply this repair to a new project version before rerunning it.',
      });
    }
    const scenarioId = scenarioIdFromTestKey(proposal.testKey);
    if (
      !scenarioId ||
      !['desktop-chromium', 'mobile-chromium', 'mobile-webkit'].includes(proposal.projectName)
    ) {
      throw new BadRequestException({
        code: 'REPAIR_RERUN_FILTER_INVALID',
        message:
          'The failed test could not be safely scoped to a single generated scenario and browser project.',
      });
    }
    const appliedProjectId = proposal.appliedProject.id;
    const run = await prisma.$transaction(async (transaction) => {
      const claimed = await transaction.generatedProject.updateMany({
        where: { id: appliedProjectId, status: { notIn: ['QUEUED', 'RUNNING'] } },
        data: { status: 'QUEUED' },
      });
      if (claimed.count === 0)
        throw new BadRequestException({
          code: 'PROJECT_NOT_READY',
          message: 'This project version already has an active execution.',
        });
      const created = await transaction.testRun.create({
        data: {
          projectId: appliedProjectId,
          status: 'QUEUED',
          testFilter: `\\[${scenarioId}\\]`,
          projectFilter: proposal.projectName,
        },
      });
      await transaction.repairProposal.update({
        where: { id: proposal.id },
        data: { status: 'RERUN_QUEUED', rerunId: created.id },
      });
      return created;
    });
    try {
      await this.queues.enqueueTestRun(run.id);
    } catch {
      await prisma.testRun.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          completedAt: new Date(),
          summary: { failureMessage: 'Could not enqueue the bounded repair rerun.' },
        },
      });
      await prisma.repairProposal.update({
        where: { id: proposal.id },
        data: { status: 'APPLIED', rerunId: null },
      });
      await prisma.generatedProject.update({
        where: { id: proposal.appliedProject.id },
        data: { status: 'READY' },
      });
      throw new BadRequestException({
        code: 'QUEUE_UNAVAILABLE',
        message: 'Could not queue the bounded repair rerun. Confirm Redis is running.',
      });
    }
    await prisma.scanStageEvent.create({
      data: {
        scanId: proposal.appliedProject.scanId,
        stage: 'REPAIR_RERUN_QUEUED',
        status: 'INFO',
        message: `Queued bounded rerun ${run.id} for one approved test and browser profile.`,
        metadata: { proposalId: proposal.id, runId: run.id, projectId: proposal.appliedProject.id },
      },
    });
    return { proposalId: proposal.id, executionId: run.id, status: 'QUEUED' };
  }
}
