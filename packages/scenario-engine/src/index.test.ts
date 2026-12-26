import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEngineScenarios,
  classifyExecutionFailure,
  explicitAssertionTimeoutMs,
  validateGeneratedScenarios,
} from './index';
import { isExecutableScenario, type PageObservation, type TestScenario } from '@aiwta/contracts';

const observation: PageObservation = {
  id: 'o1',
  scanId: 's1',
  viewportProjectId: 'desktop-chromium',
  requestedUrl: 'https://example.com',
  finalUrl: 'https://example.com',
  title: 'Example shop',
  titleEvidenceId: 'title-desktop',
  capturedAt: new Date().toISOString(),
  viewport: { width: 1440, height: 900, isMobile: false },
  pageStatus: 'loaded',
  headings: [{ level: 1, text: 'Explore the outdoors', evidenceId: 'heading-1' }],
  landmarks: [],
  images: [],
  elements: [
    {
      id: 'e1',
      type: 'button',
      role: 'button',
      accessibleName: 'Shop now',
      visible: true,
      enabled: true,
      evidenceId: 'element-e1',
    },
  ],
  documentOverflow: false,
  consoleIssues: [],
};

test('engine scenario builder uses only observed evidence', () => {
  const result = buildEngineScenarios({ observations: [observation] });
  assert.ok(result.length >= 2);
  assert.ok(
    result.every(
      (scenario) => scenario.evidenceClass === 'observed' && scenario.risk === 'read_only',
    ),
  );
});

test('scenario validator drops made-up claims without evidence', () => {
  const madeUp: TestScenario = {
    id: 'x',
    scenarioKey: 'made-up',
    title: 'A made-up success state',
    description: '',
    category: 'functional',
    priority: 'medium',
    steps: [
      {
        kind: 'heading_visible',
        expected: 'Payment successful',
        evidenceId: 'no-such-evidence',
        viewportProjectIds: ['desktop-chromium'],
      },
    ],
    expectedResults: ['Payment successful'],
    evidenceIds: ['no-such-evidence'],
    evidenceClass: 'observed',
    confidence: 0.99,
    reviewStatus: 'ready',
    risk: 'read_only',
  };
  const result = validateGeneratedScenarios({ scenarios: [madeUp] }, [observation]);
  assert.equal(result.length, 0);
});

test('classifies common generated-test failures without treating every failure as repairable', () => {
  assert.equal(
    classifyExecutionFailure(
      'Timeout 5000ms exceeded while waiting for getByRole("heading").toBeVisible()',
    ),
    'LOCATOR_NOT_FOUND',
  );
  assert.equal(
    classifyExecutionFailure('Strict mode violation: locator resolved to 2 elements'),
    'LOCATOR_AMBIGUOUS',
  );
  assert.equal(
    classifyExecutionFailure('Navigation timeout while waiting for domcontentloaded'),
    'NAVIGATION_TIMEOUT',
  );
  assert.equal(classifyExecutionFailure('Blocked by target policy'), 'NETWORK_BLOCKED');
  assert.equal(
    classifyExecutionFailure('Expected text to be visible, received none'),
    'ASSERTION_MISMATCH',
  );
});

test('recognizes only explicit timeout failures from supported Playwright expectations', () => {
  const visibilityTimeout = [
    'Error: expect(locator).toBeVisible() failed',
    '',
    'Locator: getByRole("heading")',
    'Expected: visible',
    'Timeout: 5,000ms',
    'Error: element(s) not found',
  ].join('\n');
  const titleTimeout = [
    'Error: expect(page).toHaveTitle() failed',
    'Timeout 10000ms exceeded.',
  ].join('\n');
  assert.equal(explicitAssertionTimeoutMs(visibilityTimeout), 5000);
  assert.equal(explicitAssertionTimeoutMs(titleTimeout), 10000);
  assert.equal(
    explicitAssertionTimeoutMs('Timeout 5000ms exceeded while waiting for page.goto()'),
    null,
  );
  assert.equal(
    explicitAssertionTimeoutMs('Error: expect(locator).toHaveCount() failed\\nTimeout: 5000ms'),
    null,
  );
  assert.equal(
    explicitAssertionTimeoutMs(
      'Error: expect(locator).toBeVisible() failed\\nNo explicit timeout found.',
    ),
    null,
  );
});

test('scenario validator preserves evidence-backed headings only', () => {
  const [scenario] = buildEngineScenarios({ observations: [observation] });
  const result = validateGeneratedScenarios({ scenarios: [scenario!] }, [observation]);
  assert.equal(result.length, 1);
  assert.match(result[0]!.id, /^[0-9a-f-]{36}$/i);
  assert.equal(result[0]!.steps[0]!.expected, 'Example shop');
});

test('reads the timeout from coloured Playwright output and from toHaveTitle(expected)', () => {
  assert.equal(
    explicitAssertionTimeoutMs(
      'Error: \u001b[2mexpect(\u001b[22m\u001b[31mlocator\u001b[39m\u001b[2m).\u001b[22mtoBeVisible\u001b[2m()\u001b[22m failed\n\nTimeout: 5000ms',
    ),
    5000,
  );
  assert.equal(
    explicitAssertionTimeoutMs(
      'Error: expect(page).toHaveTitle(expected) failed\n\nTimeout: 5000ms',
    ),
    5000,
  );
});

test('never offers redacted, truncated or unverified text as a check', () => {
  const page: PageObservation = {
    ...observation,
    title: 'Mail [redacted-email]',
    headings: [
      { level: 1, text: 'h'.repeat(300), evidenceId: 'long' },
      { level: 2, text: 'Hidden', locatorVerified: false, evidenceId: 'unverified' },
    ],
  };
  assert.deepEqual(
    buildEngineScenarios({ observations: [page] }).map((item) => item.steps[0]!.expected),
    ['Shop now'],
  );
});

test('limits a step to the browser profiles where the text was observed', () => {
  const mobile: PageObservation = {
    ...observation,
    id: 'o2',
    viewportProjectId: 'mobile-chromium',
    title: null,
    headings: [],
    elements: [
      { ...observation.elements[0]!, id: 'm1', evidenceId: 'mobile-menu', accessibleName: 'Menu' },
    ],
  };
  const [base] = buildEngineScenarios({ observations: [observation] });
  const step = {
    kind: 'button_visible' as const,
    expected: 'Menu',
    evidenceId: 'mobile-menu',
    viewportProjectIds: ['desktop-chromium' as const, 'mobile-chromium' as const],
  };
  const [result] = validateGeneratedScenarios(
    { scenarios: [{ ...base!, steps: [step], evidenceIds: ['mobile-menu'] }] },
    [observation, mobile],
  );
  assert.deepEqual(result!.steps[0]!.viewportProjectIds, ['mobile-chromium']);
});

test('headings in non-Latin scripts keep separate scenarios', () => {
  const page: PageObservation = {
    ...observation,
    title: null,
    elements: [],
    headings: [
      { level: 1, text: 'مرحبا', evidenceId: 'a' },
      { level: 2, text: '製品', evidenceId: 'b' },
    ],
  };
  assert.equal(buildEngineScenarios({ observations: [page] }).length, 2);
});

const rich: PageObservation = {
  ...observation,
  language: 'en',
  metaDescription: 'Gear for hikers',
  landmarks: [
    { role: 'main', evidenceId: 'l1' },
    { role: 'navigation', label: 'Primary', evidenceId: 'l2' },
  ],
  images: [{ alt: 'Tent', evidenceId: 'i1' }],
  elements: [
    ...observation.elements,
    {
      id: 'a',
      type: 'link',
      accessibleName: 'Pricing',
      href: 'https://example.com/pricing',
      visible: true,
      enabled: true,
      behavior: 'scrolls_to_anchor',
      anchor: '#pricing',
      evidenceId: 'link-a',
    },
    {
      id: 'm',
      // As captured for a `summary` element, which has no button role.
      type: 'other',
      accessibleName: 'Menu',
      visible: true,
      enabled: true,
      behavior: 'toggles',
      evidenceId: 'menu',
    },
    {
      id: 'f',
      type: 'input',
      label: 'Email',
      required: true,
      visible: true,
      enabled: true,
      evidenceId: 'email',
    },
    {
      id: 'd1',
      type: 'link',
      accessibleName: 'Docs',
      href: 'https://docs.example.org/a',
      visible: true,
      enabled: true,
      evidenceId: 'd1',
    },
    {
      id: 'd2',
      type: 'link',
      accessibleName: 'Docs',
      href: 'https://docs.example.org/b',
      visible: true,
      enabled: true,
      evidenceId: 'd2',
    },
  ],
};

test('covers every step kind and its own output passes the validator unchanged', () => {
  const mobile: PageObservation = { ...rich, id: 'o2', viewportProjectId: 'mobile-chromium' };
  const built = buildEngineScenarios({ observations: [rich, mobile] });
  const kinds = new Set(built.map((item) => item.steps[0]!.kind));
  assert.equal(kinds.size, 13);
  assert.ok(built.length <= 40);
  assert.equal(new Set(built.map((item) => item.scenarioKey)).size, built.length);
  assert.ok(built.every((item) => isExecutableScenario(item)));
  // Two links named "Docs" go to different places, so neither target can be asserted.
  assert.deepEqual(
    built
      .filter((item) => item.steps[0]!.kind === 'link_target')
      .map((item) => item.steps[0]!.value),
    ['/pricing'],
  );
  const checked = validateGeneratedScenarios({ scenarios: built }, [rich, mobile]);
  assert.deepEqual(
    checked.map((item) => ({ ...item, id: '' })),
    built.map((item) => ({ ...item, id: '' })),
  );
});

test('rejects interactions and targets that the scan did not prove', () => {
  const built = buildEngineScenarios({ observations: [rich] });
  const base = built.find((item) => item.steps[0]!.kind === 'disclosure_toggles')!;
  const forge = (step: Partial<TestScenario['steps'][number]>) =>
    validateGeneratedScenarios(
      { scenarios: [{ ...base, steps: [{ ...base.steps[0]!, ...step }] }] },
      [rich],
    );
  // "Shop now" was never clicked successfully during the scan.
  assert.deepEqual(forge({ expected: 'Shop now', evidenceId: 'element-e1', elementId: 'e1' }), []);
  const target = { kind: 'link_target' as const, expected: 'Pricing', elementId: 'a' };
  assert.deepEqual(forge({ ...target, evidenceId: 'link-a', value: '/evil' }), []);
  // A proven click that is not marked reversible is never ready to run.
  const [readOnly] = validateGeneratedScenarios({ scenarios: [{ ...base, risk: 'read_only' }] }, [
    rich,
  ]);
  assert.equal(readOnly!.reviewStatus, 'needs_review');
});

test('spare places are shared out, and one noisy kind cannot crowd out the others', () => {
  const inputs = Array.from({ length: 10 }, (_, index) => ({
    id: `i${index}`,
    type: 'input' as const,
    label: `Field ${index}`,
    visible: true,
    enabled: true,
    evidenceId: `input-${index}`,
  }));
  const simple = buildEngineScenarios({ observations: [{ ...observation, elements: inputs }] });
  assert.equal(simple.filter((item) => item.steps[0]!.kind === 'form_control_visible').length, 10);

  const headings = Array.from({ length: 100 }, (_, index) => ({
    level: 2,
    text: `Section ${index}`,
    evidenceId: `h-${index}`,
  }));
  const noisy = buildEngineScenarios({ observations: [{ ...rich, headings }] });
  assert.equal(noisy.length, 40);
  assert.equal(new Set(noisy.map((item) => item.steps[0]!.kind)).size, 13);
});
