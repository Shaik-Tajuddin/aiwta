/**
 * Locators and click checks shared by the scan and the exported tests. The generator copies this
 * compiled file into every project, so a check that passed during the scan runs unchanged later.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test';

export type Role = Parameters<Page['getByRole']>[0];

/** A name may appear more than once (header and footer links), so use the first visible match. */
export const visible = (locator: Locator) => locator.filter({ visible: true }).first();

/** Numbers change on a healthy page ("Cart (3)", "117 people"), so any number may stand in their place. */
export const pattern = (text: string) =>
  new RegExp(
    `^\\s*${text
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\s+/g, '\\s+')
      .replace(/\d+/g, '\\d+')}\\s*$`,
  );
export const textMatcher = (text: string): string | RegExp =>
  /\d/.test(text) ? pattern(text) : text;

export const byRole = (page: Page, role: Role, name?: string) =>
  page.getByRole(role, name ? { name: textMatcher(name), exact: true } : {});

export const formControl = (page: Page, name: string) => {
  const text = textMatcher(name);
  return page
    .getByLabel(text, { exact: true })
    .or(page.getByPlaceholder(text, { exact: true }))
    .or(page.getByTitle(text, { exact: true }));
};

/** Playwright gives `summary` no button role, so a disclosure also matches by tag and full text. */
const disclosure = (page: Page, name: string) =>
  byRole(page, 'button', name).or(page.locator('summary').filter({ hasText: pattern(name) }));

/** Scripts attach click handlers late, so wait (with a limit) for the page to settle. */
export const settle = (page: Page) =>
  page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => undefined);

/** A failed request (an analytics call, say) is not a crash. WebKit reports blocked ones as page errors. */
export const isScriptError = (message: string) =>
  !/due to access control checks|failed to fetch|load failed|networkerror/i.test(message);

/** WebRTC sends UDP past the proxy, so pages do not get it. Call before opening a page. */
export const blockWebRtc = (context: BrowserContext) =>
  context.addInitScript(() => {
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection'])
      Reflect.deleteProperty(window, name);
  });

/**
 * Cuts the page off from every server before a click, so that no click can save, buy or delete.
 * The route keeps the page in place when a click tries to leave it; the proxy also covers
 * WebSockets, workers and beacons.
 */
export async function cutNetwork(page: Page, proxy: { pause: () => void }): Promise<void> {
  await page.context().route('**/*', (route) => route.abort('aborted').catch(() => undefined));
  proxy.pause();
}

async function until(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

/** The element to click, or null when a click could submit, leave the page or hit a nested control. */
async function safeHandle(locator: Locator, timeoutMs: number) {
  const handle = await visible(locator)
    .elementHandle({ timeout: timeoutMs })
    .catch(() => null);
  const safe = await handle?.evaluate((node) => {
    const element = node as HTMLButtonElement;
    const link = element.closest<HTMLAnchorElement>('a[href]');
    const nested = 'a,button,input,select,textarea,[role="button"],[role="link"]';
    return (
      !element.form &&
      !element.closest('form') &&
      element.getAttribute('type') !== 'submit' &&
      !element.querySelector(nested) &&
      (!link || (!!link.hash && link.href.split('#')[0] === location.href.split('#')[0]))
    );
  });
  return safe ? handle : null;
}

/** Clicks a menu or FAQ entry twice: the first click must change its state, the second undo it. */
export async function toggles(page: Page, name: string, timeoutMs: number): Promise<boolean> {
  // One handle, because opening a control may change its name.
  const handle = await safeHandle(disclosure(page, name), timeoutMs);
  if (!handle) return false;
  const state = () =>
    handle.evaluate((node) => {
      const element = node as Element;
      const expanded = element.getAttribute('aria-expanded');
      if (expanded === 'true') {
        // Saying "open" is not enough: the panel it names has to show.
        const id = element.getAttribute('aria-controls')?.trim().split(/\s+/)[0];
        const panel = id ? document.getElementById(id) : null;
        const box = panel?.getBoundingClientRect();
        if (
          panel &&
          box &&
          (!box.width || !box.height || getComputedStyle(panel).visibility === 'hidden')
        )
          return 'open but not shown';
      }
      return (
        expanded ??
        (element.tagName === 'SUMMARY'
          ? String(Boolean(element.parentElement?.hasAttribute('open')))
          : null)
      );
    });
  const before = await state();
  if (before !== 'true' && before !== 'false') return false;
  const opposite = before === 'true' ? 'false' : 'true';
  for (const expected of [opposite, before]) {
    await handle.click({ timeout: timeoutMs });
    if (!(await until(async () => (await state()) === expected, timeoutMs))) return false;
  }
  return true;
}

/** Clicks an in-page link: the address must get the anchor and the section must be in view. */
export async function scrollsToAnchor(
  page: Page,
  name: string,
  anchor: string,
  timeoutMs: number,
): Promise<boolean> {
  // Another link may share the name, so also require the anchor.
  const link = byRole(page, 'link', name).and(page.locator(`[href$=${JSON.stringify(anchor)}]`));
  const handle = await safeHandle(link, timeoutMs);
  if (!handle) return false;
  await handle.click({ timeout: timeoutMs });
  return until(
    () =>
      page.evaluate((hash) => {
        const target = document.getElementById(decodeURIComponent(hash.slice(1)));
        if (decodeURIComponent(location.hash) !== decodeURIComponent(hash) || !target) return false;
        const box = target.getBoundingClientRect();
        return (
          box.width > 0 &&
          box.height > 0 &&
          box.bottom > 0 &&
          box.right > 0 &&
          box.top < window.innerHeight &&
          box.left < window.innerWidth
        );
      }, anchor),
    timeoutMs,
  );
}
