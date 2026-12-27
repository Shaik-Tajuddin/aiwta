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
    label: `Field ${'abcdefghij'[index]}`,
    visible: true,
    enabled: true,
    evidenceId: `input-${index}`,
  }));
  const simple = buildEngineScenarios({ observations: [{ ...observation, elements: inputs }] });
  assert.equal(simple.filter((item) => item.steps[0]!.kind === 'form_control_visible').length, 10);

  const headings = Array.from({ length: 100 }, (_, index) => ({
    level: 2,
    text: `Section ${'x'.repeat(index + 1)}`,
    evidenceId: `h-${index}`,
  }));
  const noisy = buildEngineScenarios({ observations: [{ ...rich, headings }] });
  assert.equal(noisy.length, 40);
  assert.equal(new Set(noisy.map((item) => item.steps[0]!.kind)).size, 13);
});

const link = (id: string, accessibleName: string, extra = {}) => ({
  id,
  type: 'link' as const,
  accessibleName,
  visible: true,
  enabled: true,
  evidenceId: id,
  ...extra,
});

test('repeated controls need half of their matches, and the claim comes from the scan', () => {
  const button = { ...observation.elements[0]!, accessibleName: 'Add to cart', matchCount: 9 };
  const observations = [
    { ...observation, elements: [button] },
    {
      ...observation,
      viewportProjectId: 'mobile-chromium' as const,
      elements: [{ ...button, matchCount: 5 }],
    },
  ];
  const [scenario] = buildEngineScenarios({ observations }).filter(
    (item) => item.steps[0]!.kind === 'button_visible',
  );
  assert.equal(scenario!.steps[0]!.minCount, 3);
  const claimed = { ...scenario!, steps: [{ ...scenario!.steps[0]!, minCount: 99 }] };
  const [checked] = validateGeneratedScenarios({ scenarios: [claimed] }, observations);
  assert.equal(checked!.steps[0]!.minCount, 3);
});

test('numbers do not split a check, and clocks are never checked', () => {
  const page = (viewportProjectId: PageObservation['viewportProjectId'], count: number) => ({
    ...observation,
    viewportProjectId,
    headings: [
      { level: 2, text: `${count} people are viewing`, evidenceId: `h-${count}` },
      { level: 2, text: 'Ends in 2 days 04:59', evidenceId: `clock-${count}` },
    ],
  });
  const headings = buildEngineScenarios({
    observations: [page('desktop-chromium', 117), page('mobile-chromium', 98)],
  }).filter((item) => item.steps[0]!.kind === 'heading_visible');
  assert.equal(headings.length, 1);
  assert.deepEqual(headings[0]!.steps[0]!.viewportProjectIds, [
    'desktop-chromium',
    'mobile-chromium',
  ]);
});

test('a link gets no visibility test when its destination test already proves it', () => {
  const kinds = buildEngineScenarios({
    observations: [
      {
        ...observation,
        elements: [
          link('a', 'Pricing', { href: 'https://example.com/pricing' }),
          link('b', 'Details', { href: 'https://example.com/1' }),
          link('c', 'Details', { href: 'https://example.com/2' }),
        ],
      },
    ],
  })
    .filter((item) => item.steps[0]!.kind.startsWith('link'))
    .map((item) => [item.steps[0]!.kind, item.steps[0]!.expected]);
  assert.deepEqual(kinds, [
    ['link_visible', 'Details'],
    ['link_target', 'Pricing'],
  ]);
});

test('script errors are checked only when the scan saw none', () => {
  const offered = (scriptErrorCount?: number) =>
    buildEngineScenarios({
      observations: [
        { ...observation, ...(scriptErrorCount === undefined ? {} : { scriptErrorCount }) },
      ],
    }).some((item) => item.steps[0]!.kind === 'no_script_errors');
  assert.deepEqual([offered(0), offered(1), offered()], [true, false, false]);
});

test('an emoji on the title cut leaves valid text', () => {
  const text = `${'x'.repeat(79)}\u{1F680} launch`;
  const scenario = buildEngineScenarios({ observations: [{ ...observation, title: text }] }).find(
    (item) => item.steps[0]!.kind === 'title_visible',
  )!;
  assert.doesNotMatch(scenario.title, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  assert.equal(scenario.steps[0]!.expected, text);
});

test('numbered controls share one locator, so no check may rely on telling them apart', () => {
  const field = (id: string, label: string, required: boolean) => ({
    ...link(id, label),
    type: 'input' as const,
    required,
  });
  const steps = buildEngineScenarios({
    observations: [
      {
        ...observation,
        elements: [
          link('c1', 'Chapter 1', { href: 'https://example.com/chapter/1' }),
          link('c2', 'Chapter 2', { href: 'https://example.com/chapter/2' }),
          field('p1', 'Phone 1', false),
          field('p2', 'Phone 2', true),
        ],
      },
    ],
  }).map((item) => item.steps[0]!.kind);
  assert.ok(steps.includes('link_visible') && steps.includes('form_control_visible'));
  assert.ok(!steps.includes('link_target') && !steps.includes('field_required'));
});
