import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { findProjectRoot, localRoot, resolveInside } from './index';

test('resolves a relative local data root from the workspace root', () => {
  const previousRoot = process.env.LOCAL_DATA_ROOT;
  process.env.LOCAL_DATA_ROOT = '.local';
  try {
    assert.equal(localRoot(), path.join(findProjectRoot(), '.local'));
  } finally {
    if (previousRoot === undefined) delete process.env.LOCAL_DATA_ROOT;
    else process.env.LOCAL_DATA_ROOT = previousRoot;
  }
});

test('resolves artifact paths under the configured root', () => {
  assert.equal(
    resolveInside('/tmp/artifacts', 'scan/file.png'),
    path.resolve('/tmp/artifacts/scan/file.png'),
  );
});

test('rejects traversal outside the artifact root', () => {
  assert.throws(() => resolveInside('/tmp/artifacts', '../secret.txt'), /escapes/);
});
