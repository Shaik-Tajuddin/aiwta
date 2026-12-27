import { LANDMARK_ROLES } from '@aiwta/contracts';

/**
 * Expression Playwright evaluates in the page.
 *
 * The worker is started with tsx. tsx keeps function names by rewriting every
 * nested function into a call to an esbuild helper named `__name`. That helper
 * is injected into the Node bundle only. `page.evaluate` ships the callback
 * source to the browser, so a real function here throws
 * `ReferenceError: __name is not defined` and the scan stops.
 *
 * A string is not rewritten. Playwright evaluates it as an expression.
 */
export const extractPageExpression = `(() => {
  const squash = (text) => (text || '').replace(/\\s+/g, ' ').trim();
  const visible = (element) => {
    const node = element;
    const style = window.getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      Number(style.opacity || 1) > 0 &&
      rect.width > 0 &&
      rect.height > 0
    );
  };
  const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6'))
    .filter(visible)
    .slice(0, 100)
    .map((element, index) => ({
      level: Number(element.tagName.slice(1)),
      text: squash(element.textContent).slice(0, 300),
      index,
    }))
    .filter((item) => item.text.length > 0);
  const selectors =
    'button,a[href],input,textarea,select,summary,[role="button"],[role="link"],[role="tab"]';
  const controls = Array.from(document.querySelectorAll(selectors))
    .filter(visible)
    .slice(0, 200)
    .map((element, index) => {
      const node = element;
      const tag = element.tagName.toLowerCase();
      const role =
        element.getAttribute('role') ||
        (tag === 'a'
          ? 'link'
          : tag === 'button'
            ? 'button'
            : tag === 'select'
              ? 'combobox'
              : tag === 'textarea'
                ? 'textbox'
                : tag === 'input'
                  ? node.type === 'checkbox'
                    ? 'checkbox'
                    : node.type === 'radio'
                      ? 'radio'
                      : 'textbox'
                  : tag === 'summary'
                    ? ''
                    : 'button');
      const type =
        tag === 'button' || role === 'button'
          ? 'button'
          : tag === 'a' || role === 'link'
            ? 'link'
            : tag === 'textarea'
              ? 'textarea'
              : tag === 'select'
                ? 'select'
                : tag === 'input' && node.type === 'checkbox'
                  ? 'checkbox'
                  : tag === 'input' && node.type === 'radio'
                    ? 'radio'
                    : tag === 'input'
                      ? 'input'
                      : 'other';
      const labels =
        'labels' in node && node.labels
          ? Array.from(node.labels)
              .map((label) => label.textContent || '')
              .join(' ')
          : '';
      // Same order as the browser's accessible name: a title counts only when there is no text.
      const title = element.getAttribute('title') || '';
      const content =
        tag === 'input' || tag === 'textarea' || tag === 'select'
          ? title || node.placeholder || ''
          : (element.textContent || '').trim() || title;
      // As written in the attribute, not element.hash: the generated test matches [href$=anchor].
      let anchor;
      const written = tag === 'a' ? element.getAttribute('href') || '' : '';
      const hash = written.includes('#') ? written.slice(written.indexOf('#')).trim() : '';
      if (
        hash.length > 1 &&
        hash.length <= 200 &&
        element.href.split('#')[0] === window.location.href.split('#')[0]
      ) {
        try {
          if (document.getElementById(decodeURIComponent(hash.slice(1)))) anchor = hash;
        } catch {}
      }
      return {
        index,
        type,
        disclosure:
          tag === 'summary' || (type === 'button' && element.getAttribute('aria-expanded') !== null),
        anchor,
        role,
        accessibleName: squash(element.getAttribute('aria-label') || labels || content).slice(0, 200),
        label: squash(labels).slice(0, 200),
        // A link into this same page has no destination to test; the anchor covers it.
        href:
          tag === 'a' && !(written.includes('#') && element.href.split('#')[0] === window.location.href.split('#')[0])
            ? element.href
            : undefined,
        inputType: tag === 'input' ? node.type : undefined,
        visible: visible(element),
        enabled: !('disabled' in node && node.disabled),
        required: 'required' in node ? node.required : undefined,
      };
    });
  // Only the roles Playwright's getByRole gives these elements.
  const tagRoles = {
    main: 'main',
    nav: 'navigation',
    aside: 'complementary',
    header: 'banner',
    footer: 'contentinfo',
  };
  const landmarks = Array.from(
    document.querySelectorAll(
      'main,header,nav,footer,aside,[role="main"],[role="navigation"],[role="contentinfo"],[role="banner"],[role="complementary"]',
    ),
  )
    .filter(visible)
    .map((element) => {
      const tag = element.tagName.toLowerCase();
      const explicit = element.getAttribute('role');
      const sectioned =
        (tag === 'header' || tag === 'footer') &&
        !explicit &&
        element.closest('article,aside,main,nav,section');
      return {
        role: explicit || (sectioned ? undefined : tagRoles[tag]),
        label: (element.getAttribute('aria-label') || '').trim().slice(0, 200) || undefined,
      };
    })
    .filter((item) => ${JSON.stringify(LANDMARK_ROLES)}.includes(item.role))
    .slice(0, 50)
    .map((item, index) => ({ ...item, index }));
  const images = Array.from(document.querySelectorAll('img[alt]'))
    .filter(visible)
    .map((element) => squash(element.getAttribute('alt')).slice(0, 200))
    .filter(Boolean)
    .slice(0, 50)
    .map((alt, index) => ({ alt, index }));
  const language = document.documentElement.lang || '';
  const description = document.querySelector('meta[name="description"]');
  const metaDescription = squash(description && description.getAttribute('content')).slice(0, 300);
  return {
    title: document.title || null,
    finalUrl: window.location.href,
    headings,
    controls,
    landmarks,
    images,
    language: language.length <= 35 ? language : '',
    metaDescription,
    documentOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
})()`;

export type ExtractedControl = {
  index: number;
  type: string;
  role: string;
  accessibleName: string;
  label: string;
  href: string | undefined;
  inputType: string | undefined;
  visible: boolean;
  enabled: boolean;
  required: boolean | undefined;
  disclosure: boolean;
  anchor: string | undefined;
};

export type ExtractedPage = {
  title: string | null;
  finalUrl: string;
  headings: Array<{ level: number; text: string; index: number }>;
  controls: ExtractedControl[];
  landmarks: Array<{ role: string; label: string | undefined; index: number }>;
  images: Array<{ alt: string; index: number }>;
  language: string;
  metaDescription: string;
  documentOverflow: boolean;
};

export type FullPageMetrics = { width: number; height: number };

/**
 * Prepares a page for a full-page screenshot.
 * Desktop layouts often clip footer/contact sections inside overflow containers;
 * Playwright fullPage then only captures documentElement.scrollHeight.
 * Keep this as a string for the same tsx/__name reason as extractPageExpression.
 */
export const prepareFullPageExpression = `(async () => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  if (!document.getElementById('aiwta-fullpage-style')) {
    const style = document.createElement('style');
    style.id = 'aiwta-fullpage-style';
    style.textContent =
      'html,body{height:auto!important;max-height:none!important;overflow:visible!important;}';
    document.head.appendChild(style);
  }
  for (const el of Array.from(document.querySelectorAll('body *'))) {
    const cs = window.getComputedStyle(el);
    if (/(auto|scroll)/.test(cs.overflow + cs.overflowY + cs.overflowX)) {
      el.style.setProperty('overflow', 'visible', 'important');
      el.style.setProperty('max-height', 'none', 'important');
      el.style.setProperty('height', 'auto', 'important');
    }
  }
  const docHeight = () =>
    Math.max(
      document.body ? document.body.scrollHeight : 0,
      document.documentElement.scrollHeight,
      document.documentElement.offsetHeight,
    );
  let last = 0;
  for (let i = 0; i < 40; i++) {
    const total = docHeight();
    window.scrollTo(0, Math.min(i * Math.max(window.innerHeight, 400), total));
    await sleep(40);
    if (total === last && i > 5) break;
    last = total;
  }
  window.scrollTo(0, 0);
  await sleep(80);
  let bottom = docHeight();
  for (const el of Array.from(document.querySelectorAll('body *'))) {
    const rect = el.getBoundingClientRect();
    bottom = Math.max(bottom, Math.ceil(rect.bottom + window.scrollY));
  }
  return {
    width: Math.ceil(document.documentElement.clientWidth || window.innerWidth || 0),
    height: Math.ceil(bottom),
  };
})()`;
