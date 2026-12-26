import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractPageExpression,
  prepareFullPageExpression,
  type ExtractedPage,
} from './page-script';

type FakeElement = {
  tagName: string;
  textContent: string;
  innerText: string;
  attrs: Record<string, string>;
  width: number;
  height: number;
  display: string;
  visibility: string;
  opacity: string;
  type?: string;
  disabled?: boolean;
  required?: boolean;
  href?: string;
  placeholder?: string;
  labels?: Array<{ textContent: string }>;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): { width: number; height: number };
};

function element(
  tagName: string,
  text: string,
  extra: Partial<FakeElement> & { attrs?: Record<string, string> } = {},
): FakeElement {
  const node: FakeElement = {
    tagName,
    textContent: text,
    innerText: text,
    attrs: extra.attrs ?? {},
    width: extra.width ?? 40,
    height: extra.height ?? 20,
    display: extra.display ?? 'block',
    visibility: extra.visibility ?? 'visible',
    opacity: extra.opacity ?? '1',
    getAttribute(name: string) {
      return this.attrs[name] ?? null;
    },
    getBoundingClientRect() {
      return { width: this.width, height: this.height };
    },
  };
  if (extra.type !== undefined) node.type = extra.type;
  if (extra.disabled !== undefined) node.disabled = extra.disabled;
  if (extra.required !== undefined) node.required = extra.required;
  if (extra.href !== undefined) node.href = extra.href;
  if (extra.placeholder !== undefined) node.placeholder = extra.placeholder;
  if (extra.labels !== undefined) node.labels = extra.labels;
  return node;
}

test('page expression is source text, so tsx cannot inject the Node-only __name helper', () => {
  assert.equal(extractPageExpression.includes('__name'), false);
  assert.match(extractPageExpression, /^\(\(\) => \{/);
  assert.match(extractPageExpression, /\}\)\(\)$/);
});

test('full-page prepare expression is source text without the Node-only __name helper', () => {
  assert.equal(prepareFullPageExpression.includes('__name'), false);
  assert.match(prepareFullPageExpression, /^\(async \(\) => \{/);
  assert.match(prepareFullPageExpression, /\}\)\(\)$/);
  assert.match(prepareFullPageExpression, /overflow/);
});

test('a real nested function is rewritten with __name under tsx', () => {
  const rewritten = () => {
    const visible = (value: string) => value;
    return visible('ok');
  };
  assert.match(rewritten.toString(), /__name/);
});

test('page expression reads visible content without a browser helper', () => {
  const headings = [
    element('H1', '  Welcome   aboard '),
    element('H2', 'Hidden', { display: 'none' }),
    element('H3', '   '),
  ];
  const controls = [
    element('BUTTON', ' Save '),
    element('INPUT', '', {
      type: 'checkbox',
      required: true,
      labels: [{ textContent: 'Agree' }],
    }),
    element('A', 'Pricing', { href: 'https://example.com/pricing?q=1#top' }),
    element('BUTTON', 'Skip', { width: 0 }),
  ];
  const landmarks = [element('MAIN', '', { attrs: { 'aria-label': 'Content' } })];
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
  };
  Object.assign(globalThis, {
    document: {
      title: 'Fixture',
      documentElement: { scrollWidth: 1800, lang: 'en' },
      querySelector: () => element('META', '', { attrs: { content: ' A  fixture ' } }),
      querySelectorAll(selector: string) {
        if (selector.startsWith('h1')) return headings;
        if (selector.startsWith('button')) return controls;
        if (selector.startsWith('img')) return [element('IMG', '', { attrs: { alt: ' A  cat ' } })];
        return landmarks;
      },
    },
    window: {
      innerWidth: 400,
      innerHeight: 800,
      location: { href: 'https://example.com/pricing?q=1#top' },
      getComputedStyle(node: FakeElement) {
        return { display: node.display, visibility: node.visibility, opacity: node.opacity };
      },
    },
  });
  try {
    const extracted = new Function(`return ${extractPageExpression}`)() as ExtractedPage;
    assert.equal(extracted.title, 'Fixture');
    assert.equal(extracted.finalUrl, 'https://example.com/pricing?q=1#top');
    assert.equal(extracted.documentOverflow, true);
    assert.deepEqual(
      extracted.headings.map((heading) => heading.text),
      ['Welcome aboard'],
    );
    assert.equal(extracted.headings[0]?.level, 1);
    assert.deepEqual(
      extracted.controls.map((control) => control.type),
      ['button', 'checkbox', 'link'],
    );
    assert.equal(extracted.controls[1]?.accessibleName, 'Agree');
    assert.equal(extracted.controls[1]?.required, true);
    assert.equal(extracted.controls[1]?.enabled, true);
    assert.equal(extracted.controls[2]?.href, 'https://example.com/pricing?q=1#top');
    assert.equal(extracted.landmarks[0]?.role, 'main');
    assert.equal(extracted.landmarks[0]?.label, 'Content');
    assert.equal(extracted.images[0]?.alt, 'A cat');
    assert.equal(extracted.language, 'en');
    assert.equal(extracted.metaDescription, 'A fixture');
  } finally {
    globalThis.document = previous.document;
    globalThis.window = previous.window;
  }
});
