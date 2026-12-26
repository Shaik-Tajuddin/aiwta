import {
  chromium,
  webkit,
  devices,
  type Browser,
  type BrowserContext,
  type Page,
} from 'playwright';
import { randomUUID } from 'node:crypto';
import {
  EVIDENCE_TEXT_LIMITS,
  PageObservationSchema,
  isAssertableText,
  redactSensitiveText,
  type PageObservation,
  type ViewportProjectId,
} from '@aiwta/contracts';
import { startEgressProxy, TargetPolicyError, type TargetPolicyOptions } from '@aiwta/security';
import { writeArtifact } from '@aiwta/storage';
import {
  extractPageExpression,
  prepareFullPageExpression,
  type ExtractedPage,
  type FullPageMetrics,
} from './page-script';

export class PageLoadError extends Error {
  readonly code = 'TARGET_PAGE_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'PageLoadError';
  }
}

const cleanText = (value: string, limit: number) => redactSensitiveText(value).slice(0, limit);

/** Must stay identical to the locators in the code generator's spec template. */
function evidenceLocator(
  page: Page,
  kind: 'heading' | 'button' | 'link' | 'control',
  name: string,
) {
  const options = { exact: true };
  return kind === 'control'
    ? page
        .getByLabel(name, options)
        .or(page.getByPlaceholder(name, options))
        .or(page.getByTitle(name, options))
    : page.getByRole(kind, { name, exact: true });
}

/** Runs the locator a generated test would use, so that only checks that already pass are offered. */
async function verifyLocators<T extends object>(
  page: Page,
  items: T[],
  describe: (
    item: T,
  ) => { kind: 'heading' | 'button' | 'link' | 'control'; name: string; limit: number } | null,
): Promise<Array<T & { locatorVerified?: boolean }>> {
  const cache = new Map<string, Promise<boolean>>();
  return Promise.all(
    items.map(async (item): Promise<T & { locatorVerified?: boolean }> => {
      const target = describe(item);
      if (!target) return item;
      if (!isAssertableText(target.name, target.limit)) return { ...item, locatorVerified: false };
      const key = `${target.kind}:${target.name}`;
      let found = cache.get(key);
      if (!found) {
        found = evidenceLocator(page, target.kind, target.name)
          .filter({ visible: true })
          .count()
          .then(
            (count) => count > 0,
            () => false,
          );
        cache.set(key, found);
      }
      return { ...item, locatorVerified: await found };
    }),
  );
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
  const headings = await verifyLocators(
    page,
    extracted.headings.map((heading) => ({
      level: heading.level,
      text: cleanText(heading.text, EVIDENCE_TEXT_LIMITS.heading),
      evidenceId: `${viewportProjectId}-heading-${heading.index}`,
    })),
    (heading) => ({ kind: 'heading', name: heading.text, limit: EVIDENCE_TEXT_LIMITS.heading }),
  );
  const controls = await verifyLocators(
    page,
    extracted.controls.map((element) => ({
      ...element,
      accessibleName: cleanText(element.accessibleName, EVIDENCE_TEXT_LIMITS.name),
      label: cleanText(element.label, EVIDENCE_TEXT_LIMITS.name),
    })),
    (element) =>
      element.accessibleName && element.type !== 'other'
        ? {
            kind: element.type === 'button' || element.type === 'link' ? element.type : 'control',
            name: element.accessibleName,
            limit: EVIDENCE_TEXT_LIMITS.name,
          }
        : null,
  );

  // Observe first: preparing the full-page screenshot changes the page's styles.
  const pageSize = await page
    .evaluate<FullPageMetrics>(prepareFullPageExpression)
    .catch(() => input.viewport);
  const height = Math.min(Math.max(pageSize.height, input.viewport.height, 1), 16000);
  await page.setViewportSize({ width: input.viewport.width, height }).catch(() => undefined);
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
    title: extracted.title ? cleanText(extracted.title, EVIDENCE_TEXT_LIMITS.title) : null,
    ...(titleEvidenceId ? { titleEvidenceId } : {}),
    capturedAt: new Date().toISOString(),
    viewport: input.viewport,
    pageStatus: input.pageStatus,
    headings,
    landmarks: extracted.landmarks.map((item) => ({
      role: item.role,
      ...(item.label ? { label: redactSensitiveText(item.label) } : {}),
      evidenceId: `${viewportProjectId}-landmark-${item.index}`,
    })),
    elements: controls.map((element) => ({
      id: `${viewportProjectId}-element-${element.index}`,
      type: element.type as PageObservation['elements'][number]['type'],
      ...(element.role ? { role: element.role } : {}),
      ...(element.accessibleName ? { accessibleName: element.accessibleName } : {}),
      ...(element.label ? { label: element.label } : {}),
      ...(element.href ? { href: safeHref(element.href, requestedUrl) } : {}),
      ...(element.inputType ? { inputType: element.inputType } : {}),
      visible: element.visible,
      enabled: element.enabled,
      ...(typeof element.required === 'boolean' ? { required: element.required } : {}),
      ...(element.locatorVerified === undefined
        ? {}
        : { locatorVerified: element.locatorVerified }),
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

export async function inspectViewport(
  scanId: string,
  requestedUrl: string,
  id: ViewportProjectId,
  policy: TargetPolicyOptions = {},
  timeoutMs = Number(process.env.BROWSER_JOB_TIMEOUT_MS || 180000),
): Promise<Awaited<ReturnType<typeof collectObservation>>> {
  const config = viewportOptions(id);
  const blockedHosts: string[] = [];
  const proxy = await startEgressProxy({ ...policy, onBlocked: (host) => blockedHosts.push(host) });
  let browser: Browser | undefined;
  // Closing the browser is the only way to stop a page stuck in an endless script.
  let expired = false;
  const deadline = setTimeout(() => {
    expired = true;
    void browser?.close().catch(() => undefined);
  }, timeoutMs);
  let context: BrowserContext | undefined;
  try {
    browser = await (config.engine === 'webkit' ? webkit : chromium).launch({
      headless: true,
      proxy: { server: proxy.url },
    });
    context = await browser.newContext({ ...config.context, serviceWorkers: 'block' });
    const page = await context.newPage();
    let mainHost = new URL(requestedUrl).host;
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame())
        mainHost = new URL(request.url()).host;
    });
    const consoleIssues: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && consoleIssues.length < 30)
        consoleIssues.push(cleanText(message.text(), EVIDENCE_TEXT_LIMITS.consoleIssue));
    });
    page.on('pageerror', (error) => {
      if (consoleIssues.length < 30)
        consoleIssues.push(cleanText(error.message, EVIDENCE_TEXT_LIMITS.consoleIssue));
    });
    let status: 'loaded' | 'partial' = 'loaded';
    try {
      const response = await page.goto(requestedUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 35000,
      });
      if (response && !response.ok())
        throw new PageLoadError(
          `The page returned HTTP ${response.status()}. Scan it again when it loads normally.`,
        );
    } catch (error) {
      if (blockedHosts.includes(mainHost))
        throw new TargetPolicyError(
          `The page leads to an address that the target policy blocks (${mainHost}).`,
        );
      if (error instanceof PageLoadError) throw error;
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      if (!timedOut || !/^https?:/.test(page.url()))
        throw new PageLoadError(
          `The page could not be opened: ${cleanText(error instanceof Error ? error.message : 'navigation failed', 300)}`,
        );
      status = 'partial';
      consoleIssues.push(cleanText(error.message, EVIDENCE_TEXT_LIMITS.consoleIssue));
    }
    // Client-side apps render after domcontentloaded, so wait (with a limit) for the page to settle.
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);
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
  } catch (error) {
    if (expired)
      throw new PageLoadError(
        `The page did not finish within ${Math.round(timeoutMs / 1000)} seconds.`,
      );
    throw error;
  } finally {
    clearTimeout(deadline);
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    await proxy.close();
  }
}
