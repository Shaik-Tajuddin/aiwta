import test from 'node:test';
import assert from 'node:assert/strict';
import { redactSensitiveText } from '@aiwta/contracts';
import { buildMockScenarios } from '@aiwta/scenario-engine';
import { parseScenarios, toSanitizedEvidence } from './index';
import type { PageObservation } from '@aiwta/contracts';

const observation: PageObservation = {
  id: 'obs', scanId: 's', viewportProjectId: 'desktop-chromium', requestedUrl: 'https://example.test/account?token=abc',
  finalUrl: 'https://example.test/account?token=abc', title: 'Contact jane@example.com', titleEvidenceId: 't', capturedAt: new Date().toISOString(),
  viewport: { width: 1440, height: 900, isMobile: false }, pageStatus: 'loaded', headings: [], landmarks: [],
  elements: [{ id: 'e', type: 'input', label: 'Phone', placeholder: '555-555-5555', visible: true, enabled: true, evidenceId: 'e1' }], consoleIssues: []
};

test('sanitizes user-visible evidence before it is sent to a provider', () => {
  const output = toSanitizedEvidence([observation]);
  assert.ok(!output.includes('jane@example.com'));
  assert.ok(!output.includes('555-555-5555'));
  assert.ok(!output.includes('token=abc'));
  assert.ok(output.includes('[redacted-email]'));
});

test('redacts likely secrets from text', () => {
  const clean = redactSensitiveText('Bearer abcdefghijklmnopqrstuvwxyz and user@example.org');
  assert.ok(!clean.includes('user@example.org'));
  assert.ok(!clean.includes('abcdefghijklmnopqrstuvwxyz'));
});

test('oversized evidence stays valid JSON within the limit', () => {
  const elements = Array.from({ length: 200 }, (_, index) => ({ id: `e${index}`, type: 'link' as const, accessibleName: `Product link ${index}`, visible: true, enabled: true, evidenceId: `ev${index}` }));
  const output = toSanitizedEvidence([{ ...observation, elements }, { ...observation, elements }], 8000);
  assert.ok(output.length <= 8000);
  assert.ok(JSON.parse(output)[0].controls.length > 0);
});

test('keeps valid scenarios and rejects an answer with none', () => {
  const [valid] = buildMockScenarios({ observations: [{ ...observation, title: 'Shop' }] });
  assert.equal(parseScenarios({ scenarios: [valid, { title: 'incomplete' }] }).length, 1);
  assert.throws(() => parseScenarios({ scenarios: [{ title: 'incomplete' }] }), /scenario contract/);
});
