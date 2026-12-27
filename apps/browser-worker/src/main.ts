import { Worker } from 'bullmq';
import { prisma } from '@aiwta/database';
import {
  redactSensitiveText,
  viewportProjectIds,
  type PageObservation,
  type ViewportProjectId,
} from '@aiwta/contracts';
import { generateScenarios } from '@aiwta/ai-provider';
import { validateGeneratedScenarios } from '@aiwta/scenario-engine';
import { validateTargetUrl, TargetPolicyError } from '@aiwta/security';
import { ensureLocalDirectories, removeScanFiles } from '@aiwta/storage';
import { inspectViewport } from './inspect';

const queueName = 'browser-inspection';
const log = (message: string, context?: string) =>
  console.log(
    JSON.stringify({
      level: 'info',
      at: new Date().toISOString(),
      worker: 'browser-worker',
      ...(context ? { context } : {}),
      message,
    }),
  );

function redisConnection() {
  const url = new URL(process.env.REDIS_URL || 'redis://redis:6379');
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
    maxRetriesPerRequest: null as null,
  };
}

class ScanCancelledError extends Error {}

/** Moves the scan forward unless it was cancelled, so that a late worker cannot undo a cancellation. */
async function setStage(
  scanId: string,
  stage: string,
  status: string,
  message: string,
  metadata?: object,
) {
  const updated = await prisma.scan.updateMany({
    where: { id: scanId, status: { not: 'CANCELLED' } },
    data: { status: stage, currentStage: stage },
  });
  if (updated.count === 0) throw new ScanCancelledError();
  await recordEvent(scanId, stage, status, message, metadata);
}

async function recordEvent(
  scanId: string,
  stage: string,
  status: string,
  message: string,
  metadata?: object,
) {
  await prisma.scanStageEvent.create({
    data: { scanId, stage, status, message, ...(metadata ? { metadata } : {}) },
  });
}

async function failScan(scanId: string, code: string, message: string) {
  const failed = await prisma.scan.updateMany({
    where: { id: scanId, status: { not: 'CANCELLED' } },
    data: { status: 'FAILED', currentStage: 'FAILED', errorCode: code, errorMessage: message },
  });
  if (failed.count) await recordEvent(scanId, 'FAILED', 'FAILED', message, { code });
}

function responsiveFindings(observations: PageObservation[]) {
  const desktop = observations.find((item) => item.viewportProjectId === 'desktop-chromium');
  const mobile = observations.filter((item) => item.viewportProjectId !== 'desktop-chromium');
  const findings: Array<{
    findingKey: string;
    type: string;
    severity: string;
    details: object;
    evidenceIds: string[];
  }> = [];
  for (const item of mobile) {
    if (item.documentOverflow)
      findings.push({
        findingKey: `overflow:${item.viewportProjectId}`,
        type: 'possible_horizontal_overflow',
        severity: 'low',
        details: {
          viewport: item.viewportProjectId,
          message:
            'Document width exceeds the mobile viewport. This is a heuristic; intentional scrollers need review.',
        },
        evidenceIds: [item.evidenceArtifactId, item.screenshotArtifactId].filter(
          (id): id is string => Boolean(id),
        ),
      });
  }
  if (desktop && mobile.length) {
    const desktopNames = new Set(
      desktop.elements
        .filter((element) => element.visible && element.accessibleName)
        .map((element) => `${element.type}:${element.accessibleName!.toLowerCase()}`),
    );
    for (const item of mobile) {
      const mobileNames = new Set(
        item.elements
          .filter((element) => element.visible && element.accessibleName)
          .map((element) => `${element.type}:${element.accessibleName!.toLowerCase()}`),
      );
      const desktopOnly = [...desktopNames].filter((name) => !mobileNames.has(name)).slice(0, 10);
      const mobileOnly = [...mobileNames].filter((name) => !desktopNames.has(name)).slice(0, 10);
      if (desktopOnly.length || mobileOnly.length) {
        const desktopEvidence = desktop.elements
          .filter(
            (element) =>
              element.visible &&
              element.accessibleName &&
              desktopOnly.includes(`${element.type}:${element.accessibleName.toLowerCase()}`),
          )
          .map((element) => element.evidenceId);
        const mobileEvidence = item.elements
          .filter(
            (element) =>
              element.visible &&
              element.accessibleName &&
              mobileOnly.includes(`${element.type}:${element.accessibleName.toLowerCase()}`),
          )
          .map((element) => element.evidenceId);
        const evidenceIds = [
          desktop.evidenceArtifactId,
          item.evidenceArtifactId,
          ...desktopEvidence,
          ...mobileEvidence,
        ]
          .filter((id): id is string => Boolean(id))
          .slice(0, 30);
        findings.push({
          findingKey: `viewport-diff:${item.viewportProjectId}`,
          type: 'viewport_component_difference',
          severity: 'info',
          details: {
            comparedWith: 'desktop-chromium',
            desktopOnly,
            mobileOnly,
            message: 'Visible controls differ by viewport. Differences may be intentional.',
          },
          evidenceIds,
        });
      }
    }
  }
  return findings;
}

async function processScan(scanId: string) {
  const scan = await prisma.scan.findUnique({ where: { id: scanId } });
  // A redelivered job must not redo a finished scan, because that would erase the reviews.
  if (!scan || !['QUEUED', 'INSPECTING', 'GENERATING_SCENARIOS'].includes(scan.status)) return;
  try {
    await ensureLocalDirectories();
    const checkedUrl = await validateTargetUrl(scan.requestedUrl);
    const configured = (scan.config as { viewportProjectIds?: string[] } | null)
      ?.viewportProjectIds;
    const ids = (configured ?? ['desktop-chromium', 'mobile-chromium']).filter(
      (id): id is ViewportProjectId => viewportProjectIds.includes(id as ViewportProjectId),
    );
    if (!ids.length) throw new Error('No supported viewport projects were selected.');
    await setStage(
      scanId,
      'INSPECTING',
      'RUNNING',
      'Opening isolated browser sessions and collecting rendered-page evidence.',
      { projectCount: ids.length },
    );
    const observations: PageObservation[] = [];
    for (const id of ids) {
      const current = await prisma.scan.findUnique({
        where: { id: scanId },
        select: { status: true },
      });
      if (!current || current.status === 'CANCELLED') return;
      const result = await inspectViewport(scanId, checkedUrl.toString(), id);
      observations.push(result.model);
      await prisma.pageObservation.upsert({
        where: { scanId_viewportProjectId: { scanId, viewportProjectId: id } },
        create: {
          scanId,
          viewportProjectId: id,
          pageModel: result.model as object,
          screenshotKey: result.screenshotArtifact?.storageKey ?? null,
        },
        update: {
          pageModel: result.model as object,
          screenshotKey: result.screenshotArtifact?.storageKey ?? null,
        },
      });
      if (result.screenshotArtifact)
        await prisma.evidenceArtifact.create({
          data: {
            id: result.screenshotArtifact.id,
            scanId,
            type: 'screenshot',
            storageKey: result.screenshotArtifact.storageKey,
            sha256: result.screenshotArtifact.sha256,
            metadata: { viewportProjectId: id },
          },
        });
      await prisma.evidenceArtifact.create({
        data: {
          id: result.evidenceArtifact.id,
          scanId,
          type: 'observation_json',
          storageKey: result.evidenceArtifact.storageKey,
          sha256: result.evidenceArtifact.sha256,
          metadata: { viewportProjectId: id },
        },
      });
      await recordEvent(scanId, 'INSPECTING', 'INFO', `Captured ${id} observation.`, {
        viewportProjectId: id,
        pageStatus: result.model.pageStatus,
      });
    }
    const findings = responsiveFindings(observations);
    await prisma.responsiveFinding.deleteMany({ where: { scanId } });
    for (const finding of findings)
      await prisma.responsiveFinding.create({
        data: {
          scanId,
          findingKey: finding.findingKey,
          type: finding.type,
          severity: finding.severity,
          details: finding.details,
          evidenceIds: finding.evidenceIds,
        },
      });
    await setStage(
      scanId,
      'GENERATING_SCENARIOS',
      'RUNNING',
      'Generating conservative scenarios from sanitized observation evidence.',
    );
    const started = Date.now();
    const scanConfig = scan.config as { scenarioPrompt?: string } | null;
    const aiResult = await generateScenarios({
      observations,
      requirements: scan.requirements,
      ...(scanConfig?.scenarioPrompt?.trim()
        ? { systemPrompt: scanConfig.scenarioPrompt.trim() }
        : {}),
    });
    const scenarios = validateGeneratedScenarios(
      { scenarios: aiResult.scenarios },
      observations,
      scan.requirements,
    );
    await prisma.testScenario.deleteMany({ where: { scanId } });
    for (const scenario of scenarios)
      await prisma.testScenario.create({
        data: {
          id: scenario.id,
          scanId,
          scenarioKey: scenario.scenarioKey,
          title: scenario.title,
          description: scenario.description,
          category: scenario.category,
          priority: scenario.priority,
          steps: scenario.steps as object,
          expectedResults: scenario.expectedResults as object,
          evidenceIds: scenario.evidenceIds as object,
          evidenceClass: scenario.evidenceClass,
          confidence: scenario.confidence,
          reviewStatus: scenario.reviewStatus,
          risk: scenario.risk,
          ...(scenario.requirementRef ? { requirementRef: scenario.requirementRef } : {}),
        },
      });
    await prisma.agentExecution.create({
      data: {
        scanId,
        agentName: 'scenario-generator',
        promptVersion: aiResult.promptVersion,
        provider: aiResult.provider,
        model: aiResult.model,
        status: 'COMPLETED',
        ...(aiResult.usage ? { usage: aiResult.usage as object } : {}),
        durationMs: Date.now() - started,
      },
    });
    await setStage(
      scanId,
      'SCENARIOS_READY',
      'COMPLETED',
      `Scenario generation complete. ${scenarios.length} scenarios were checked against captured evidence. Review them before generating tests.`,
      {
        scenarioCount: scenarios.length,
        model: aiResult.model,
        provider: aiResult.provider,
        tokens: aiResult.usage?.totalTokens,
      },
    );
  } catch (error) {
    if (error instanceof ScanCancelledError) {
      log('Scan was cancelled.', scanId);
      return;
    }
    const code =
      error instanceof TargetPolicyError
        ? error.code
        : (error as { code?: string })?.code || 'SCAN_FAILED';
    const safeMessage =
      error instanceof Error
        ? redactSensitiveText(error.message).slice(0, 500)
        : 'Scan failed for an unknown reason.';
    await failScan(scanId, code, safeMessage);
    log(`Scan failed (${code}): ${safeMessage}`, scanId);
  }
}

void ensureLocalDirectories()
  .then(() => {
    const parsedConcurrency = Number(process.env.BROWSER_WORKER_CONCURRENCY || 1);
    const concurrency =
      Number.isFinite(parsedConcurrency) && parsedConcurrency > 0 ? parsedConcurrency : 1;
    const worker = new Worker(
      queueName,
      async (job) => {
        const scanId = typeof job.data?.scanId === 'string' ? job.data.scanId : '';
        if (!scanId) throw new Error('Queue job is missing scanId.');
        await processScan(scanId);
        // The scan was deleted while it ran, so nothing else would remove the files written since.
        if (!(await prisma.scan.count({ where: { id: scanId } }))) await removeScanFiles(scanId);
      },
      {
        connection: redisConnection(),
        concurrency,
        lockDuration: Number(process.env.BROWSER_JOB_TIMEOUT_MS || 180000) + 30000,
      },
    );
    worker.on('ready', () =>
      log(
        `Connected to Redis and listening for browser-inspection jobs (concurrency=${concurrency}).`,
      ),
    );
    worker.on('failed', (job, error) => {
      log(`Job ${job?.id ?? 'unknown'} failed: ${redactSensitiveText(error.message)}`);
      // Reached only when the worker died or the database was down, because processScan records ordinary failures itself.
      if (job?.data?.scanId && job.finishedOn)
        void failScan(
          job.data.scanId,
          'WORKER_FAILED',
          'The browser worker stopped before the scan finished. Start a new scan.',
        ).catch(() => undefined);
    });
    process.on('SIGTERM', () => {
      void worker.close().finally(() => prisma.$disconnect());
    });
    process.on('SIGINT', () => {
      void worker.close().finally(() => prisma.$disconnect());
    });
  })
  .catch((error) => {
    console.error('Worker startup failed:', error);
    process.exitCode = 1;
  });
