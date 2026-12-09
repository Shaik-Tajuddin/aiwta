import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMockScenarios,
  classifyExecutionFailure,
  explicitAssertionTimeoutMs,
  validateGeneratedScenarios,
} from './index';
import type { PageObservation, TestScenario } from '@aiwta/contracts';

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

test('mock scenario builder uses only observed evidence', () => {
  const result = buildMockScenarios({ observations: [observation] });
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
  const [scenario] = buildMockScenarios({ observations: [observation] });
  const result = validateGeneratedScenarios({ scenarios: [scenario!] }, [observation]);
  assert.equal(result.length, 1);
  assert.match(result[0]!.id, /^[0-9a-f-]{36}$/i);
  assert.equal(result[0]!.steps[0]!.expected, 'Example shop');
});
