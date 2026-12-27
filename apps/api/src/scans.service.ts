import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import {
  ComposePromptSchema,
  CreateScanSchema,
  PageObservationSchema,
  ReviewScenarioSchema,
  ScenarioPrioritySchema,
  TestScenarioSchema,
  isExecutableScenario,
  viewportProjectIds as knownViewportProjectIds,
  type TestScenario,
  type ViewportProjectId,
} from '@aiwta/contracts';
import { composeScenarioPrompt, resolveSystemPrompt } from '@aiwta/ai-provider';
import { prisma } from '@aiwta/database';
import { validateTargetUrl, normalizeUrlForDisplay, TargetPolicyError } from '@aiwta/security';
import { artifactPath, projectPath, removeScanFiles } from '@aiwta/storage';
import { generateProject as createProjectFiles, zipProject } from '@aiwta/code-generator';
import { validateGeneratedScenarios } from '@aiwta/scenario-engine';
import { QueueService } from './queue.service';

const CANCELLABLE = [
  'CREATED',
  'VALIDATING_TARGET',
  'QUEUED',
  'INSPECTING',
  'GENERATING_SCENARIOS',
];

// The database would sort these words alphabetically.
const priorityRank = (priority: string) =>
  (ScenarioPrioritySchema.options as string[]).indexOf(priority);

const queueUnavailable = () =>
  new BadRequestException({
    code: 'QUEUE_UNAVAILABLE',
    message: 'Could not reach the job queue. Confirm Redis is running.',
  });

@Injectable()
export class ScansService {
  constructor(private readonly queues: QueueService) {}

  async createScan(body: unknown) {
    const input = CreateScanSchema.safeParse(body);
    if (!input.success)
      throw new BadRequestException({
        code: 'SCAN_INPUT_INVALID',
        message: input.error.issues.map((issue) => issue.message).join(' '),
      });
    let target: URL;
    try {
      target = await validateTargetUrl(input.data.url);
    } catch (error) {
      if (error instanceof TargetPolicyError)
        throw new BadRequestException({ code: error.code, message: error.message });
      throw new BadRequestException({
        code: 'TARGET_DNS_ERROR',
        message: 'Could not validate the target hostname.',
      });
    }
    const sensitiveQuery = [...target.searchParams.keys()].some((key) =>
      /token|secret|password|session|auth|credential|signature|access|refresh|api[-_]?key|(?:^|[_-])key(?:$|[_-])|^key$|code/i.test(
        key,
      ),
    );
    if (sensitiveQuery)
      throw new BadRequestException({
        code: 'SENSITIVE_URL_QUERY',
        message: 'Remove token, password, session, or API-key values from the URL before scanning.',
      });

    const scenarioPrompt = input.data.scenarioPrompt.trim();
    const scan = await prisma.scan.create({
      data: {
        requestedUrl: target.toString(),
        displayUrl: normalizeUrlForDisplay(target.toString()),
        requirements: input.data.requirements,
        authorized: true,
        status: 'QUEUED',
        currentStage: 'QUEUED',
        config: {
          viewportProjectIds: input.data.viewportProjectIds,
          ...(scenarioPrompt ? { scenarioPrompt } : {}),
        },
      },
    });
    await prisma.scanStageEvent.create({
      data: {
        scanId: scan.id,
        stage: 'QUEUED',
        status: 'INFO',
        message: 'Scan accepted. A browser worker will inspect the approved target.',
      },
    });
    try {
      await this.queues.enqueueScan(scan.id);
    } catch {
      await prisma.scan.update({
        where: { id: scan.id },
        data: {
          status: 'FAILED',
          currentStage: 'FAILED',
          errorCode: 'QUEUE_UNAVAILABLE',
          errorMessage: 'Could not enqueue the scan. Confirm Redis is running.',
        },
      });
      throw queueUnavailable();
    }
    return { scanId: scan.id, status: 'QUEUED', createdAt: scan.createdAt.toISOString() };
  }

  composePrompt(body: unknown) {
    const input = ComposePromptSchema.safeParse(body);
    if (!input.success)
      throw new BadRequestException({
        code: 'PROMPT_INPUT_INVALID',
        message: input.error.issues.map((issue) => issue.message).join(' '),
      });
    return {
      prompt: composeScenarioPrompt(input.data.intent, resolveSystemPrompt()),
    };
  }

  async listScans(limit = 30) {
    const scans = await prisma.scan.findMany({
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(Math.trunc(limit) || 30, 1), 1000),
      include: { _count: { select: { observations: true, scenarios: true, projects: true } } },
    });
    return scans.map((scan) => ({
      id: scan.id,
      url: scan.displayUrl,
      status: scan.status,
      currentStage: scan.currentStage,
      createdAt: scan.createdAt.toISOString(),
      observationCount: scan._count.observations,
      scenarioCount: scan._count.scenarios,
      projectCount: scan._count.projects,
      errorMessage: scan.errorMessage,
    }));
  }

  async getScan(scanId: string) {
    const scan = await prisma.scan.findUnique({
      where: { id: scanId },
      include: {
        observations: { orderBy: { viewportProjectId: 'asc' } },
        scenarios: { orderBy: { createdAt: 'asc' } },
        stageEvents: { orderBy: { createdAt: 'asc' } },
        // 'low' before 'info': the more serious one first.
        responsiveFindings: { orderBy: { severity: 'desc' } },
        projects: {
          orderBy: { version: 'desc' },
          include: {
            testRuns: {
              orderBy: { startedAt: 'desc' },
              include: {
                results: true,
                repairProposals: {
                  orderBy: { createdAt: 'desc' },
                  include: { rerun: { select: { id: true, status: true } } },
                },
                repairProposal: { include: { rerun: { select: { id: true, status: true } } } },
              },
            },
          },
        },
      },
    });
    if (!scan) throw new NotFoundException({ code: 'SCAN_NOT_FOUND', message: 'Scan not found.' });
    scan.scenarios.sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority));
    const config = scan.config as {
      viewportProjectIds?: string[];
      scenarioPrompt?: string;
    } | null;
    const selectedViewports = (config?.viewportProjectIds ?? []).filter(
      (id): id is ViewportProjectId => knownViewportProjectIds.includes(id as ViewportProjectId),
    );
    return {
      id: scan.id,
      url: scan.displayUrl,
      requirements: scan.requirements,
      scenarioPrompt: typeof config?.scenarioPrompt === 'string' ? config.scenarioPrompt : '',
      status: scan.status,
      currentStage: scan.currentStage,
      errorCode: scan.errorCode,
      errorMessage: scan.errorMessage,
      createdAt: scan.createdAt.toISOString(),
      updatedAt: scan.updatedAt.toISOString(),
      viewportProjectIds: selectedViewports.length
        ? selectedViewports
        : (['desktop-chromium', 'mobile-chromium'] satisfies ViewportProjectId[]),
      observations: scan.observations.map((item) => item.pageModel),
      scenarios: scan.scenarios.map((item) => ({
        id: item.id,
        scenarioKey: item.scenarioKey,
        title: item.title,
        description: item.description,
        category: item.category,
        priority: item.priority,
        steps: item.steps,
        expectedResults: item.expectedResults,
        evidenceIds: item.evidenceIds,
        evidenceClass: item.evidenceClass,
        confidence: item.confidence,
        reviewStatus: item.reviewStatus,
        executable: isExecutableScenario(item as unknown as TestScenario),
        risk: item.risk,
        requirementRef: item.requirementRef,
      })),
      stageEvents: scan.stageEvents.map((item) => ({
        id: item.id,
        stage: item.stage,
        status: item.status,
        message: item.message,
        createdAt: item.createdAt.toISOString(),
      })),
      responsiveFindings: scan.responsiveFindings.map((item) => ({
        id: item.id,
        type: item.type,
        severity: item.severity,
        details: item.details,
        evidenceIds: item.evidenceIds,
      })),
      projects: scan.projects.map((project) => ({
        id: project.id,
        version: project.version,
        status: project.status,
        zipUrl: project.zipPath ? `/api/v1/projects/${project.id}/download` : null,
        createdAt: project.createdAt.toISOString(),
        testRuns: project.testRuns.map((run) => ({
          id: run.id,
          status: run.status,
          summary: run.summary,
          reportUrl: run.reportPath ? `/api/v1/executions/${run.id}/report` : null,
          createdAt: run.createdAt.toISOString(),
          startedAt: run.startedAt?.toISOString() ?? null,
          completedAt: run.completedAt?.toISOString() ?? null,
          results: run.results,
          repairProposals: [
            ...run.repairProposals,
            ...(run.repairProposal ? [run.repairProposal] : []),
          ].map((proposal) => ({
            id: proposal.id,
            testRunId: proposal.testRunId,
            testResultId: proposal.testResultId,
            sourceProjectId: proposal.sourceProjectId,
            appliedProjectId: proposal.appliedProjectId,
            rerunId: proposal.rerunId,
            rerunStatus: proposal.rerun?.status ?? null,
            testKey: proposal.testKey,
            projectName: proposal.projectName,
            failureCategory: proposal.failureCategory,
            status: proposal.status,
            attempt: proposal.attempt,
            reason: proposal.reason,
            evidenceIds: proposal.evidenceIds,
            patch: proposal.patch,
            createdAt: proposal.createdAt.toISOString(),
            reviewedAt: proposal.reviewedAt?.toISOString() ?? null,
            rerunCompletedAt: proposal.rerunCompletedAt?.toISOString() ?? null,
          })),
        })),
      })),
    };
  }

  async getScenarios(scanId: string) {
    await this.assertScan(scanId);
    const scenarios = await prisma.testScenario.findMany({
      where: { scanId },
      orderBy: { createdAt: 'asc' },
    });
    return scenarios.map((item) => ({
      id: item.id,
      scenarioKey: item.scenarioKey,
      title: item.title,
      description: item.description,
      category: item.category,
      priority: item.priority,
      steps: item.steps,
      expectedResults: item.expectedResults,
      evidenceIds: item.evidenceIds,
      evidenceClass: item.evidenceClass,
      confidence: item.confidence,
      reviewStatus: item.reviewStatus,
      risk: item.risk,
      requirementRef: item.requirementRef,
    }));
  }

  async reviewScenario(scanId: string, scenarioId: string, body: unknown) {
    const input = ReviewScenarioSchema.safeParse(body);
    if (!input.success)
      throw new BadRequestException({
        code: 'SCENARIO_REVIEW_INVALID',
        message: 'Review status must be approved, excluded, or needs_review.',
      });
    await this.assertScan(scanId);
    const existing = await prisma.testScenario.findFirst({ where: { id: scenarioId, scanId } });
    if (!existing)
      throw new NotFoundException({ code: 'SCENARIO_NOT_FOUND', message: 'Scenario not found.' });
    // Generation would drop it silently, so do not let it look approved.
    if (
      input.data.reviewStatus === 'approved' &&
      !isExecutableScenario(existing as unknown as TestScenario)
    )
      throw new BadRequestException({
        code: 'SCENARIO_NOT_EXECUTABLE',
        message:
          'This scenario is not fully backed by captured evidence, so it cannot become a test. Exclude it, or scan again.',
      });
    const updated = await prisma.testScenario.update({
      where: { id: scenarioId },
      data: {
        reviewStatus: input.data.reviewStatus,
        ...(input.data.title ? { title: input.data.title } : {}),
        ...(input.data.description !== undefined ? { description: input.data.description } : {}),
      },
    });
    return {
      id: updated.id,
      reviewStatus: updated.reviewStatus,
      title: updated.title,
      description: updated.description,
    };
  }

  /** Approves the scenarios that passed every evidence check and that nobody has reviewed yet. */
  async approveReady(scanId: string) {
    await this.assertScan(scanId);
    const { count } = await prisma.testScenario.updateMany({
      where: { scanId, reviewStatus: 'ready' },
      data: { reviewStatus: 'approved' },
    });
    return { approvedCount: count };
  }

  async generateProject(scanId: string) {
    const scan = await this.assertScan(scanId);
    const observationsRaw = await prisma.pageObservation.findMany({ where: { scanId } });
    const observations = observationsRaw.map((item) => PageObservationSchema.parse(item.pageModel));
    const approvedRows = await prisma.testScenario.findMany({
      where: { scanId, reviewStatus: 'approved' },
    });
    if (approvedRows.length === 0)
      throw new BadRequestException({
        code: 'NO_APPROVED_SCENARIOS',
        message: 'Approve at least one evidence-backed scenario before generating a project.',
      });
    const approved = approvedRows.map((row) =>
      TestScenarioSchema.parse({
        id: row.id,
        scenarioKey: row.scenarioKey,
        title: row.title,
        description: row.description,
        category: row.category,
        priority: row.priority,
        steps: row.steps,
        expectedResults: row.expectedResults,
        evidenceIds: row.evidenceIds,
        evidenceClass: row.evidenceClass,
        confidence: row.confidence,
        reviewStatus: row.reviewStatus,
        risk: row.risk,
        ...(row.requirementRef ? { requirementRef: row.requirementRef } : {}),
      }),
    );
    const evidenceChecked = validateGeneratedScenarios(
      { scenarios: approved },
      observations,
      scan.requirements,
    );
    const storedIds = new Map(approved.map((item) => [item.scenarioKey, item.id]));
    const executable = evidenceChecked.filter(isExecutableScenario).map((item) => ({
      ...item,
      id: storedIds.get(item.scenarioKey) ?? item.id,
      reviewStatus: 'approved' as const,
    }));
    if (executable.length === 0)
      throw new BadRequestException({
        code: 'NO_EXECUTABLE_SCENARIOS',
        message:
          'Approved scenarios no longer match captured evidence. Re-run the scan or review the scenarios again.',
      });

    const projectId = randomUUID();
    const projectCount = await prisma.generatedProject.count({ where: { scanId } });
    const version = projectCount + 1;
    const zipKey = `${scanId}/${projectId}-project.zip`;
    const zipAbsolutePath = artifactPath(zipKey);
    try {
      const generated = await createProjectFiles({
        projectId,
        scanId,
        name: `aiwta-${projectId.slice(0, 8)}`,
        scenarios: executable,
      });
      await zipProject(generated.directory, zipAbsolutePath);
      const zipBytes = await fs.readFile(zipAbsolutePath);
      await prisma.$transaction([
        prisma.generatedProject.create({
          data: {
            id: projectId,
            scanId,
            version,
            status: 'READY',
            projectPath: projectId,
            zipPath: zipKey,
            manifest: generated.manifest as object,
          },
        }),
        prisma.evidenceArtifact.create({
          data: {
            scanId,
            type: 'project_zip',
            storageKey: zipKey,
            sha256: createHash('sha256').update(zipBytes).digest('hex'),
            metadata: { projectId, bytes: zipBytes.length },
          },
        }),
        prisma.scan.update({
          where: { id: scanId },
          data: { status: 'PROJECT_READY', currentStage: 'PROJECT_READY' },
        }),
      ]);
    } catch (error) {
      await fs.rm(projectPath(projectId), { recursive: true, force: true }).catch(() => undefined);
      await fs.rm(zipAbsolutePath, { force: true }).catch(() => undefined);
      // Unique constraint: another request created this version first.
      if ((error as { code?: string }).code === 'P2002')
        throw new BadRequestException({
          code: 'PROJECT_VERSION_CONFLICT',
          message: 'Another export of this scan just finished. Refresh to see it.',
        });
      throw error;
    }
    await this.stage(
      scanId,
      'PROJECT_READY',
      'COMPLETED',
      'Generated an independent Playwright TypeScript project from approved scenarios.',
    );
    return {
      projectId,
      version,
      scenarioCount: executable.length,
      skippedCount: approvedRows.length - executable.length,
      downloadUrl: `/api/v1/projects/${projectId}/download`,
    };
  }

  async downloadProject(projectId: string): Promise<{ absolutePath: string; filename: string }> {
    const project = await prisma.generatedProject.findUnique({ where: { id: projectId } });
    if (!project?.zipPath)
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Generated project ZIP not found.',
      });
    const absolutePath = artifactPath(project.zipPath);
    await fs.access(absolutePath).catch(() => {
      throw new NotFoundException({
        code: 'PROJECT_ARCHIVE_MISSING',
        message: 'The project archive is no longer present in local storage.',
      });
    });
    return { absolutePath, filename: `aiwta-${project.id.slice(0, 8)}-playwright.zip` };
  }

  async downloadExecutionReport(
    executionId: string,
  ): Promise<{ absolutePath: string; filename: string }> {
    const run = await prisma.testRun.findUnique({
      where: { id: executionId },
      select: { id: true, reportPath: true },
    });
    if (!run || !run.reportPath)
      throw new NotFoundException({
        code: 'EXECUTION_REPORT_NOT_FOUND',
        message: 'Execution report is not available yet.',
      });
    const absolutePath = artifactPath(run.reportPath);
    await fs.access(absolutePath).catch(() => {
      throw new NotFoundException({
        code: 'EXECUTION_REPORT_MISSING',
        message: 'The execution report is no longer present in local storage.',
      });
    });
    return { absolutePath, filename: `aiwta-${run.id.slice(0, 8)}-execution-report.zip` };
  }

  async startExecution(projectId: string) {
    const project = await prisma.generatedProject.findUnique({
      where: { id: projectId },
      include: { scan: true },
    });
    if (!project)
      throw new NotFoundException({
        code: 'PROJECT_NOT_FOUND',
        message: 'Generated project not found.',
      });
    // Claim the project in one statement so that two clicks cannot start two runs in the same directory.
    const run = await prisma.$transaction(async (transaction) => {
      const claimed = await transaction.generatedProject.updateMany({
        where: {
          id: projectId,
          status: { in: ['READY', 'COMPLETED', 'COMPLETED_WITH_ISSUES', 'FAILED'] },
        },
        data: { status: 'QUEUED' },
      });
      if (claimed.count === 0)
        throw new BadRequestException({
          code: 'PROJECT_NOT_READY',
          message: 'Project is not ready to run or already has an active execution.',
        });
      return transaction.testRun.create({ data: { projectId, status: 'QUEUED' } });
    });
    try {
      await this.queues.enqueueTestRun(run.id);
    } catch {
      await prisma.testRun.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          completedAt: new Date(),
          summary: { failureMessage: 'Could not enqueue the run. Confirm Redis is running.' },
        },
      });
      await prisma.generatedProject.update({
        where: { id: projectId },
        data: { status: project.status },
      });
      throw queueUnavailable();
    }
    return { executionId: run.id, status: 'QUEUED' };
  }

  async getExecution(runId: string) {
    const run = await prisma.testRun.findUnique({
      where: { id: runId },
      include: { results: true, project: { select: { scanId: true, version: true } } },
    });
    if (!run)
      throw new NotFoundException({ code: 'EXECUTION_NOT_FOUND', message: 'Test run not found.' });
    return {
      id: run.id,
      projectId: run.projectId,
      scanId: run.project.scanId,
      version: run.project.version,
      status: run.status,
      summary: run.summary,
      startedAt: run.startedAt?.toISOString() ?? null,
      completedAt: run.completedAt?.toISOString() ?? null,
      results: run.results,
    };
  }

  async cancelScan(scanId: string) {
    const scan = await this.assertScan(scanId);
    const cancelled = await prisma.scan.updateMany({
      where: { id: scanId, status: { in: CANCELLABLE } },
      data: { status: 'CANCELLED', currentStage: 'CANCELLED' },
    });
    if (cancelled.count === 0) return { id: scanId, status: scan.status };
    // The worker also stops when it sees CANCELLED, so the scan is cancelled even without Redis.
    await this.queues.removeScan(scanId).catch(() => undefined);
    await this.stage(scanId, 'CANCELLED', 'INFO', 'Scan cancellation requested.');
    return { id: scanId, status: 'CANCELLED' };
  }

  async rescanScan(scanId: string) {
    const scan = await this.assertScan(scanId);
    if (!['FAILED', 'CANCELLED'].includes(scan.status))
      throw new BadRequestException({
        code: 'SCAN_NOT_RESCANNABLE',
        message: 'Only a failed or cancelled scan can be re-queued with the same id.',
      });
    const removed = await this.queues.removeScan(scanId).catch(() => {
      throw queueUnavailable();
    });
    if (!removed)
      throw new BadRequestException({
        code: 'SCAN_STILL_STOPPING',
        message: 'The previous scan is still stopping. Try again in a moment.',
      });
    const staleArtifacts = await prisma.evidenceArtifact.findMany({
      where: { scanId, type: { in: ['screenshot', 'observation_json'] } },
      select: { storageKey: true },
    });
    for (const artifact of staleArtifacts)
      await fs.rm(artifactPath(artifact.storageKey), { force: true }).catch(() => undefined);
    await prisma.$transaction([
      prisma.pageObservation.deleteMany({ where: { scanId } }),
      prisma.testScenario.deleteMany({ where: { scanId } }),
      prisma.responsiveFinding.deleteMany({ where: { scanId } }),
      prisma.scanStageEvent.deleteMany({ where: { scanId } }),
      prisma.agentExecution.deleteMany({ where: { scanId } }),
      prisma.evidenceArtifact.deleteMany({
        where: { scanId, type: { in: ['screenshot', 'observation_json'] } },
      }),
      prisma.scan.update({
        where: { id: scanId },
        data: {
          status: 'QUEUED',
          currentStage: 'QUEUED',
          errorCode: null,
          errorMessage: null,
        },
      }),
    ]);
    await this.stage(
      scanId,
      'QUEUED',
      'INFO',
      'Re-scan requested. Reusing this scan id; previous inspection evidence was cleared.',
    );
    try {
      await this.queues.enqueueScan(scanId);
    } catch {
      await prisma.scan.update({
        where: { id: scanId },
        data: {
          status: 'FAILED',
          currentStage: 'FAILED',
          errorCode: 'QUEUE_UNAVAILABLE',
          errorMessage: 'Could not enqueue the scan. Confirm Redis is running.',
        },
      });
      throw queueUnavailable();
    }
    return { scanId, status: 'QUEUED' };
  }

  async deleteScan(scanId: string) {
    await this.assertScan(scanId);
    // Files go inside the transaction: when one cannot be removed, the scan stays and can be deleted again.
    await prisma.$transaction(
      async (transaction) => {
        // Blocks an export from adding a project between the two queries below.
        await transaction.$queryRaw`SELECT id FROM scans WHERE id = ${scanId}::uuid FOR UPDATE`;
        const projects = await transaction.generatedProject.findMany({
          where: { scanId },
          select: { id: true },
        });
        // The runner would write its report after the files are gone.
        const deleted = await transaction.scan.deleteMany({
          where: { id: scanId, projects: { none: { testRuns: { some: { status: 'RUNNING' } } } } },
        });
        if (deleted.count === 0)
          throw new BadRequestException({
            code: 'SCAN_RUNNING_TESTS',
            message: 'Tests of this scan are still running. Delete it when they have finished.',
          });
        await removeScanFiles(
          scanId,
          projects.map((project) => project.id),
        ).catch(() => {
          throw new BadRequestException({
            code: 'SCAN_FILES_LOCKED',
            message:
              'Some files of this scan could not be removed, so it was kept. Close them or check the permissions of .local, then delete it again.',
          });
        });
      },
      { timeout: 60000 },
    );
    await this.queues.removeScan(scanId).catch(() => undefined);
    return { id: scanId, deleted: true };
  }

  private async assertScan(scanId: string) {
    const scan = await prisma.scan.findUnique({ where: { id: scanId } });
    if (!scan) throw new NotFoundException({ code: 'SCAN_NOT_FOUND', message: 'Scan not found.' });
    return scan;
  }

  private async stage(
    scanId: string,
    stage: string,
    status: string,
    message: string,
    metadata?: unknown,
  ) {
    await prisma.scanStageEvent.create({
      data: {
        scanId,
        stage,
        status,
        message,
        ...(metadata ? { metadata: metadata as object } : {}),
      },
    });
  }
}
