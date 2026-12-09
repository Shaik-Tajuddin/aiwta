import test from 'node:test';
import assert from 'node:assert/strict';
import { redactSensitiveText } from '@aiwta/contracts';
import { toSanitizedEvidence } from './index';
import type { PageObservation } from '@aiwta/contracts';

const observation: PageObservation = {
  id: 'obs',
  scanId: 's',
  viewportProjectId: 'desktop-chromium',
  requestedUrl: 'https://example.test/account?token=abc',
  finalUrl: 'https://example.test/account?token=abc',
  title: 'Contact jane@example.com',
  titleEvidenceId: 't',
  capturedAt: new Date().toISOString(),
  viewport: { width: 1440, height: 900, isMobile: false },
  pageStatus: 'loaded',
  headings: [],
  landmarks: [],
  elements: [
    {
      id: 'e',
      type: 'input',
      label: 'Phone',
      placeholder: '555-555-5555',
      visible: true,
      enabled: true,
      evidenceId: 'e1',
    },
  ],
  consoleIssues: [],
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
