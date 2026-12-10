import { Worker } from 'bullmq';
import {
  chromium,
  webkit,
  devices,
  type Browser,
  type BrowserContext,
  type Page,
} from 'playwright';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { prisma } from '@aiwta/database';
import {
  PageObservationSchema,
  redactSensitiveText,
  viewportProjectIds,
  type PageObservation,
  type ViewportProjectId,
} from '@aiwta/contracts';
import { generateScenarios } from '@aiwta/ai-provider';
import { validateGeneratedScenarios } from '@aiwta/scenario-engine';
import { validateTargetUrl, TargetPolicyError } from '@aiwta/security';
import { ensureLocalDirectories, writeArtifact } from '@aiwta/storage';
import {
  extractPageExpression,
  prepareFullPageExpression,
  type ExtractedPage,
  type FullPageMetrics,
} from './page-script';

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

function viewportOptions(id: ViewportProjectId) {
  if (id === 'desktop-chromium')
    return {
      engine: 'chromium' as const,
      context: {
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        isMobile: false,
        hasTouch: false,
      },
    };
  if (id === 'mobile-chromium') {
    const device = devices['Pixel 7'];
    if (!device)
      throw new Error('Pinned Playwright release does not contain the Pixel 7 descriptor.');
    return { engine: 'chromium' as const, context: { ...device } };
  }
  const device = devices['iPhone 13'];
  if (!device)
    throw new Error('Pinned Playwright release does not contain the iPhone 13 descriptor.');
  return { engine: 'webkit' as const, context: { ...device } };
}

function safeHref(value: string, base: string): string | undefined {
  try {
    const url = new URL(value, base);
    url.search = '';
    url.hash = '';
    return `${url.origin}${url.pathname}`.slice(0, 2048);
  } catch {
    return undefined;
  }
}

async function collectObservation(input: {
  page: Page;
  scanId: string;
  requestedUrl: string;
  viewportProjectId: ViewportProjectId;
  viewport: { width: number; height: number; isMobile: boolean };
  pageStatus: 'loaded' | 'partial' | 'failed';
  consoleIssues: string[];
}) {
  const { page, scanId, requestedUrl, viewportProjectId } = input;
  const extracted = await page.evaluate<ExtractedPage>(extractPageExpression);

  // Observe first, then unlock overflow / scroll so the screenshot includes clipped sections.
  const pageSize = await page
    .evaluate<FullPageMetrics>(prepareFullPageExpression)
    .catch(() => ({ width: input.viewport.width, height: input.viewport.height }));
  const captureHeight = Math.min(Math.max(pageSize.height, input.viewport.height, 1), 16000);
  await page
    .setViewportSize({ width: input.viewport.width, height: captureHeight })
    .catch(() => undefined);
  const screenshot = await page
    .screenshot({ fullPage: true, animations: 'disabled', timeout: 20000 })
    .catch(() => undefined);
  const screenshotArtifact = screenshot
    ? await writeArtifact(scanId, `screenshot-${viewportProjectId}`, '.png', screenshot)
    : undefined;
  const titleEvidenceId = extracted.title ? `${viewportProjectId}-title` : undefined;
  const model: PageObservation = PageObservationSchema.parse({
    id: randomUUID(),
    scanId,
    viewportProjectId,
    requestedUrl,
    finalUrl: safeHref(extracted.finalUrl, requestedUrl) || requestedUrl,
    title: extracted.title ? redactSensitiveText(extracted.title) : null,
    ...(titleEvidenceId ? { titleEvidenceId } : {}),
    capturedAt: new Date().toISOString(),
    viewport: input.viewport,
    pageStatus: input.pageStatus,
    headings: extracted.headings.map((heading) => ({
      level: heading.level,
      text: redactSensitiveText(heading.text).slice(0, 300),
      evidenceId: `${viewportProjectId}-heading-${heading.index}`,
    })),
    landmarks: extracted.landmarks.map((item) => ({
      role: item.role,
      ...(item.label ? { label: redactSensitiveText(item.label).slice(0, 200) } : {}),
      evidenceId: `${viewportProjectId}-landmark-${item.index}`,
    })),
    elements: extracted.controls.map((element) => ({
      id: `${viewportProjectId}-element-${element.index}`,
      type: element.type as PageObservation['elements'][number]['type'],
      ...(element.role ? { role: element.role } : {}),
      ...(element.accessibleName
        ? { accessibleName: redactSensitiveText(element.accessibleName).slice(0, 200) }
        : {}),
      ...(element.label ? { label: redactSensitiveText(element.label).slice(0, 200) } : {}),
      ...(element.href ? { href: safeHref(element.href, requestedUrl) } : {}),
      ...(element.inputType ? { inputType: element.inputType.slice(0, 30) } : {}),
      visible: element.visible,
      enabled: element.enabled,
      ...(typeof element.required === 'boolean' ? { required: element.required } : {}),
      evidenceId: `${viewportProjectId}-element-${element.index}`,
    })),
    documentOverflow: extracted.documentOverflow,
    consoleIssues: input.consoleIssues.slice(0, 30),
    ...(screenshotArtifact ? { screenshotArtifactId: screenshotArtifact.id } : {}),
  });
  const evidenceArtifact = await writeArtifact(
    scanId,
    `observation-${viewportProjectId}`,
    '.json',
    JSON.stringify(model, null, 2),
  );
  return {
    model: { ...model, evidenceArtifactId: evidenceArtifact.id },
    screenshotArtifact,
    evidenceArtifact,
  };
}

async function inspectViewport(
  scanId: string,
  requestedUrl: string,
  id: ViewportProjectId,
): Promise<Awaited<ReturnType<typeof collectObservation>>> {
  const config = viewportOptions(id);
  const browser: Browser =
    config.engine === 'webkit'
      ? await webkit.launch({ headless: true })
      : await chromium.launch({ headless: true });
  let context: BrowserContext | undefined;
  try {
    const contextOptions = { ...config.context } as Parameters<Browser['newContext']>[0];
    context = await browser.newContext(contextOptions);
    await context.route('**/*', async (route) => {
      const target = route.request().url();
      if (/^(data|blob|about):/i.test(target)) {
        await route.continue();
        return;
      }
      try {
        await validateTargetUrl(target);
        await route.continue();
      } catch (error) {
        log(
          `Blocked browser request under target policy (${error instanceof TargetPolicyError ? error.code : 'URL_POLICY'}).`,
          id,
        );
        await route.abort('blockedbyclient');
      }
    });
    const page = await context.newPage();
    const consoleIssues: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && consoleIssues.length < 30)
        consoleIssues.push(redactSensitiveText(message.text()));
    });
    page.on('pageerror', (error) => {
      if (consoleIssues.length < 30) consoleIssues.push(redactSensitiveText(error.message));
    });
    let status: 'loaded' | 'partial' | 'failed' = 'loaded';
    try {
      await page.goto(requestedUrl, { waitUntil: 'domcontentloaded', timeout: 35000 });
    } catch (error) {
      status = page.url() === 'about:blank' ? 'failed' : 'partial';
      consoleIssues.push(
        redactSensitiveText(error instanceof Error ? error.message : 'Navigation failed.'),
      );
    }
    // domcontentloaded fires before client-side apps render; wait (bounded) for network idle
    // so the capture includes the rendered page rather than an empty shell.
    if (status !== 'failed') {
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
    }
    await page
      .locator('body')
      .waitFor({ state: 'visible', timeout: 2000 })
      .catch(() => undefined);
    const rawViewport = await page
      .evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
      .catch(() => ({ width: 1440, height: 900 }));
    return await collectObservation({
      page,
      scanId,
      requestedUrl,
      viewportProjectId: id,
      viewport: { ...rawViewport, isMobile: id !== 'desktop-chromium' },
      pageStatus: status,
      consoleIssues,
    });
  } finally {
    await context?.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}

async function recordStage(
  scanId: string,
  stage: string,
  status: string,
  message: string,
  metadata?: object,
) {
  await prisma.scan
    .update({ where: { id: scanId }, data: { currentStage: stage } })
    .catch(() => undefined);
  await prisma.scanStageEvent.create({
    data: { scanId, stage, status, message, ...(metadata ? { metadata } : {}) },
  });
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
  if (!scan || scan.status === 'CANCELLED') return;
  try {
    await ensureLocalDirectories();
    const checkedUrl = await validateTargetUrl(scan.requestedUrl);
    const configured = (scan.config as { viewportProjectIds?: string[] } | null)
      ?.viewportProjectIds;
    const ids = (configured ?? ['desktop-chromium', 'mobile-chromium']).filter(
      (id): id is ViewportProjectId => viewportProjectIds.includes(id as ViewportProjectId),
    );
    if (!ids.length) throw new Error('No supported viewport projects were selected.');
    await prisma.scan.update({
      where: { id: scanId },
      data: { status: 'INSPECTING', currentStage: 'INSPECTING' },
    });
    await recordStage(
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
      await recordStage(scanId, 'INSPECTING', 'INFO', `Captured ${id} observation.`, {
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
    await prisma.scan.update({
      where: { id: scanId },
      data: { status: 'GENERATING_SCENARIOS', currentStage: 'GENERATING_SCENARIOS' },
    });
    await recordStage(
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
    await prisma.scan.update({
      where: { id: scanId },
      data: { status: 'SCENARIOS_READY', currentStage: 'SCENARIOS_READY' },
    });
    await recordStage(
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
    const code =
      error instanceof TargetPolicyError
        ? error.code
        : (error as { code?: string })?.code || 'SCAN_FAILED';
    const safeMessage =
      error instanceof Error
        ? redactSensitiveText(error.message).slice(0, 500)
        : 'Scan failed for an unknown reason.';
    await prisma.scan
      .update({
        where: { id: scanId },
        data: {
          status: 'FAILED',
          currentStage: 'FAILED',
          errorCode: code,
          errorMessage: safeMessage,
        },
      })
      .catch(() => undefined);
    await prisma.scanStageEvent
      .create({
        data: {
          scanId,
          stage: 'FAILED',
          status: 'FAILED',
          message: safeMessage,
          metadata: { code },
        },
      })
      .catch(() => undefined);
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
    worker.on('failed', (job, error) =>
      log(`Job ${job?.id ?? 'unknown'} failed: ${redactSensitiveText(error.message)}`),
    );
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
