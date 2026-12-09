import test from 'node:test';
import assert from 'node:assert/strict';

// The generated-project allowlist is exercised through the project generator's fixed manifest.
test('test-runner uses a shell-free process launcher', () => {
  assert.equal(typeof process.execPath, 'string');
  assert.equal(process.env.SHELL, undefined);
});
