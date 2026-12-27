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
  clip,
  isAssertableText,
  redactSensitiveText,
  type PageObservation,
  type ViewportProjectId,
} from '@aiwta/contracts';
import {
  blockWebRtc,
  byRole,
  cutNetwork,
  formControl,
  isScriptError,
  scrollsToAnchor,
  settle,
  toggles,
  type Role,
} from '@aiwta/code-generator/dist/page-checks';
import {
  startEgressProxy,
  TargetPolicyError,
  type EgressProxy,
  type TargetPolicyOptions,
} from '@aiwta/security';
import { writeArtifact } from '@aiwta/storage';
import {
  extractPageExpression,
  prepareFullPageExpression,
  type ExtractedControl,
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

const cleanText = (value: string, limit: number) => clip(redactSensitiveText(value), limit);

type LocatorKind = 'control' | Role;
type Verified = { locatorVerified?: boolean; matchCount?: number };

/** Runs the locator a generated test would use, so that only checks that already pass are offered. */
async function verifyLocators<T extends object>(
  page: Page,
  items: T[],
  describe: (item: T) => { kind: LocatorKind; name: string; limit: number } | null,
): Promise<Array<T & Verified>> {
  const cache = new Map<string, Promise<number>>();
  return Promise.all(
    items.map(async (item): Promise<T & Verified> => {
      const target = describe(item);
      if (!target) return item;
      // Only landmarks may have no name; they are then located by role alone.
      if (target.name && !isAssertableText(target.name, target.limit))
        return { ...item, locatorVerified: false };
      const key = `${target.kind}:${target.name}`;
      let found = cache.get(key);
      if (!found) {
        found = (
          target.kind === 'control'
            ? formControl(page, target.name)
            : byRole(page, target.kind, target.name)
        )
          .filter({ visible: true })
          .count()
          .catch(() => 0);
        cache.set(key, found);
      }
      const count = await found;
      return { ...item, locatorVerified: count > 0, ...(count > 1 ? { matchCount: count } : {}) };
    }),
  );
}

const PROBE_LIMIT = 10;
const PROBE_ACTION_MS = 1500;
const PROBE_BUDGET_MS = 20000;

type Behavior = Pick<PageObservation['elements'][number], 'behavior' | 'anchor'>;
type VerifiedControl = ExtractedControl & Verified;

/** Which menus, FAQ entries and in-page links to try, without repeating a name. */
function probeCandidates(controls: VerifiedControl[]): VerifiedControl[] {
  const candidates = new Map<string, VerifiedControl>();
  for (const control of controls) {
    const { accessibleName: name, disclosure, anchor } = control;
    if (!control.visible || !control.enabled) continue;
    if (!isAssertableText(name, EVIDENCE_TEXT_LIMITS.name)) continue;
    if (!disclosure && !(anchor && control.type === 'link' && control.locatorVerified)) continue;
    const key = `${name}:${disclosure ? '' : anchor}`;
    if (!candidates.has(key)) candidates.set(key, control);
  }
  return [...candidates.values()].slice(0, PROBE_LIMIT);
}

/**
 * Tries clicks on a page someone owns. `page` is a throwaway copy that is cut off from the network
 * first, so nothing can be saved or bought and the captured evidence stays untouched. Never throws.
 */
async function probeBehaviors(
  page: Page,
  proxy: EgressProxy,
  candidates: VerifiedControl[],
): Promise<Map<number, Behavior>> {
  const proven = new Map<number, Behavior>();
  try {
    await settle(page);
    await cutNetwork(page, proxy);
    page.context().on('page', (popup) => void popup.close().catch(() => undefined));
    const end = Date.now() + PROBE_BUDGET_MS;
    for (const { accessibleName: name, disclosure, anchor, index } of candidates) {
      if (Date.now() > end) break;
      if (disclosure) {
        if (await toggles(page, name, PROBE_ACTION_MS).catch(() => false))
          proven.set(index, { behavior: 'toggles' });
      } else if (await scrollsToAnchor(page, name, anchor!, PROBE_ACTION_MS).catch(() => false))
        proven.set(index, { behavior: 'scrolls_to_anchor', anchor: anchor! });
    }
  } catch {
    // The page is unusable for probing; what was proven before still holds.
  }
  return proven;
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

/** WebKit refuses pictures over 32767 pixels, which a phone page reaches at full sharpness. */
const fullPicture = (page: Page) => {
  const options = { fullPage: true, animations: 'disabled', timeout: 20000 } as const;
  return page.screenshot(options).catch(() => page.screenshot({ ...options, scale: 'css' }));
};

/** For pages that fit the screen or scroll inside a container, which is opened up first. */
async function captureUnscrolled(
  page: Page,
  viewport: { width: number; height: number },
): Promise<Buffer | undefined> {
  const pageSize = await page
    .evaluate<FullPageMetrics>(prepareFullPageExpression)
    .catch(() => viewport);
  const height = Math.min(Math.max(pageSize.height, viewport.height, 1), MAX_CAPTURE_HEIGHT);
  await page.setViewportSize({ width: viewport.width, height }).catch(() => undefined);
  return fullPicture(page).catch(() => undefined);
}

const MAX_CAPTURE_HEIGHT = 16000;
const CAPTURE_BUDGET_MS = 60000;

/**
 * Photographs the page one screen at a time and joins the pictures. Many sites show a section only
 * while it is in view, so a single full-page picture of them is mostly empty. Fixed bars appear once
 * per screen. Returns undefined when the document itself does not scroll; otherwise the page is gone.
 */
async function captureByScrolling(page: Page, screen: number): Promise<Buffer | undefined> {
  const position = () =>
    page.evaluate(() => ({ y: window.scrollY, height: document.documentElement.scrollHeight }));
  const shots: Array<{ image: string; overlap: number }> = [];
  const end = Date.now() + CAPTURE_BUDGET_MS;
  let previous = -1;
  let next = 0;
  while (shots.length * screen < MAX_CAPTURE_HEIGHT && Date.now() < end) {
    await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), next);
    // Time for sections to fade in.
    await page.waitForTimeout(500);
    // Read the position back: a page may move the visitor, for example when its intro ends.
    const { y, height } = await position();
    if (y === previous) break;
    const image = await page.screenshot({
      type: 'jpeg',
      quality: 85,
      animations: 'disabled',
      timeout: 20000,
    });
    shots.push({
      image: image.toString('base64'),
      overlap: y > previous && shots.length ? Math.max(0, previous + screen - y) : 0,
    });
    if (y + screen >= height - 1) break;
    previous = y;
    next = y + screen;
  }
  if (shots.length < 2) return undefined;
  // Leave the site first: its animations can use all the processor time that joining needs.
  await page.goto('about:blank');
  await page.setContent(
    `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0">${shots
      .map(
        ({ image, overlap }) =>
          `<div style="overflow:hidden"><img style="display:block;width:100%;margin-top:-${overlap}px" src="data:image/jpeg;base64,${image}"></div>`,
      )
      .join('')}`,
  );
  // Loaded is not decoded: WebKit would leave some of the pictures blank.
  await page.evaluate(() => Promise.all(Array.from(document.images, (image) => image.decode())));
  return fullPicture(page);
}

async function collectObservation(input: {
  page: Page;
  scanId: string;
  requestedUrl: string;
  viewportProjectId: ViewportProjectId;
  viewport: { width: number; height: number; isMobile: boolean };
  pageStatus: 'loaded' | 'partial' | 'failed';
  consoleIssues: string[];
  scriptErrorCount: () => number;
  probe: (candidates: VerifiedControl[]) => Promise<Map<number, Behavior>>;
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

  const landmarks = await verifyLocators(
    page,
    extracted.landmarks.map((item) => ({
      role: item.role,
      ...(item.label ? { label: cleanText(item.label, EVIDENCE_TEXT_LIMITS.name) } : {}),
      evidenceId: `${viewportProjectId}-landmark-${item.index}`,
    })),
    (item) => ({
      kind: item.role as LocatorKind,
      name: item.label ?? '',
      limit: EVIDENCE_TEXT_LIMITS.name,
    }),
  );
  const images = await verifyLocators(
    page,
    extracted.images.map((image) => ({
      alt: cleanText(image.alt, EVIDENCE_TEXT_LIMITS.name),
      evidenceId: `${viewportProjectId}-image-${image.index}`,
    })),
    (image) => ({ kind: 'img', name: image.alt, limit: EVIDENCE_TEXT_LIMITS.name }),
  );

  // Observe first: taking the picture scrolls the page or changes its styles.
  const screenshot =
    (await captureByScrolling(page, input.viewport.height).catch(() => undefined)) ??
    (await captureUnscrolled(page, input.viewport));
  const screenshotArtifact = screenshot
    ? await writeArtifact(scanId, `screenshot-${viewportProjectId}`, '.png', screenshot)
    : undefined;
  const candidates = probeCandidates(controls);
  const behaviors = candidates.length ? await input.probe(candidates) : new Map<number, Behavior>();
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
    landmarks,
    images,
    ...(extracted.language ? { language: cleanText(extracted.language, 35) } : {}),
    ...(extracted.metaDescription
      ? { metaDescription: cleanText(extracted.metaDescription, EVIDENCE_TEXT_LIMITS.title) }
      : {}),
    elements: controls.map((element) => ({
      id: `${viewportProjectId}-element-${element.index}`,
      type: element.type as PageObservation['elements'][number]['type'],
      ...(element.role ? { role: cleanText(element.role, 60) } : {}),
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
      ...(element.matchCount ? { matchCount: element.matchCount } : {}),
      ...behaviors.get(element.index),
      evidenceId: `${viewportProjectId}-element-${element.index}`,
    })),
    documentOverflow: extracted.documentOverflow,
    scriptErrorCount: input.scriptErrorCount(),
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
    await blockWebRtc(context);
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
    let scriptErrors = 0;
    page.on('pageerror', (error) => {
      if (isScriptError(error.message)) scriptErrors += 1;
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
    await settle(page);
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
      scriptErrorCount: () => scriptErrors,
      probe: async (candidates) => {
        const copy = await browser!.newContext({ ...config.context, serviceWorkers: 'block' });
        await blockWebRtc(copy);
        const copyPage = await copy.newPage();
        const response = await copyPage
          .goto(requestedUrl, { waitUntil: 'domcontentloaded', timeout: 35000 })
          .catch(() => null);
        return response?.ok() ? probeBehaviors(copyPage, proxy, candidates) : new Map();
      },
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
