import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicAddress, validateTargetUrl, TargetPolicyError } from './index';

test('blocks private, loopback, link-local and reserved addresses', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.1',
    '192.168.1.10',
    '169.254.169.254',
    '::1',
    'fc00::1',
    'fe80::1',
  ]) {
    assert.equal(isPublicAddress(ip), false, `${ip} should not be public`);
  }
});

test('allows a public literal and preserves HTTP(S) scheme', async () => {
  const result = await validateTargetUrl('https://93.184.216.34/example');
  assert.equal(result.protocol, 'https:');
  await assert.rejects(() => validateTargetUrl('file:///etc/passwd'), TargetPolicyError);
});

test('allows only exact configured local fixture hosts', async () => {
  const allowed = await validateTargetUrl('http://golden-site:8080/', {
    allowlist: 'golden-site:8080',
  });
  assert.equal(allowed.hostname, 'golden-site');
  await assert.rejects(
    () => validateTargetUrl('http://golden-site:8080/', { allowlist: 'golden-site' }),
    TargetPolicyError,
  );
  await assert.rejects(() => validateTargetUrl('http://127.0.0.1:5432/'), TargetPolicyError);
});

test('rejects URLs with embedded credentials', async () => {
  await assert.rejects(() => validateTargetUrl('https://user:pass@example.com'), TargetPolicyError);
});
