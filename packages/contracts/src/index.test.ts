import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CreateScanSchema,
  ScenarioStepSchema,
  isAssertableText,
  redactSensitiveText,
} from './index';

test('scan input requires explicit authorization and allows only HTTP(S)', () => {
  const valid = { url: 'https://staging.example.test/page', authorizedToTest: true };
  assert.equal(CreateScanSchema.safeParse(valid).success, true);
  assert.equal(CreateScanSchema.safeParse({ ...valid, authorizedToTest: false }).success, false);
  assert.equal(CreateScanSchema.safeParse({ ...valid, url: 'file:///etc/passwd' }).success, false);
  assert.equal(
    CreateScanSchema.safeParse({ ...valid, url: 'https://user:pass@example.test' }).success,
    false,
  );
});

test('executable scenario steps are limited to visible, read-only assertions', () => {
  const base = { kind: 'heading_visible', expected: 'Welcome', evidenceId: 'heading-1' };
  assert.equal(ScenarioStepSchema.safeParse(base).success, true);
  assert.equal(ScenarioStepSchema.safeParse({ ...base, kind: 'click_button' }).success, false);
  assert.equal(
    ScenarioStepSchema.safeParse({ ...base, arbitraryCode: 'process.exit(1)' }).success,
    false,
  );
});

test('redacts common sensitive text and credential query parameters', () => {
  const clean = redactSensitiveText(
    'Email jane@example.test, https://example.test/?token=abc123&key=keep-this&password=guess-me&access_token=hidden&public=ok',
  );
  assert.ok(!clean.includes('jane@example.test'));
  assert.ok(!clean.includes('abc123'));
  assert.ok(!clean.includes('guess-me'));
  assert.ok(!clean.includes('hidden'));
  assert.ok(!clean.includes('keep-this'));
  assert.ok(clean.includes('public=ok'));
});

test('redaction keeps the full text and stays fast on large logs', () => {
  const log = `${'npm output line 12345 - ok.\n'.repeat(45000)}final error`;
  const started = Date.now();
  assert.ok(redactSensitiveText(log).endsWith('final error'));
  redactSensitiveText('a'.repeat(1200000));
  redactSensitiveText('1 '.repeat(600000));
  assert.ok(Date.now() - started < 10000, 'redaction took too long');
});

test('redacted or truncated text is not assertable', () => {
  assert.equal(isAssertableText('Shop now', 200), true);
  assert.equal(isAssertableText('Email [redacted-email]', 200), false);
  assert.equal(isAssertableText('x'.repeat(200), 200), false);
});
