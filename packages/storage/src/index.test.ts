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

test('removeScanFiles deletes only the scan artifact folder', async () => {
  const { mkdtemp, mkdir, writeFile, access, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { removeScanFiles, localRoot } = await import('./index');
  const previous = process.env.LOCAL_DATA_ROOT;
  const root = await mkdtemp(path.join(tmpdir(), 'aiwta-storage-'));
  process.env.LOCAL_DATA_ROOT = root;
  try {
    const scanId = '11111111-1111-4111-8111-111111111111';
    const projectId = '22222222-2222-4222-8222-222222222222';
    const artifactFile = path.join(localRoot(), 'artifacts', scanId, 'shot.png');
    const projectFile = path.join(localRoot(), 'projects', projectId, 'package.json');
    await mkdir(path.dirname(artifactFile), { recursive: true });
    await mkdir(path.dirname(projectFile), { recursive: true });
    await writeFile(artifactFile, 'png');
    await writeFile(projectFile, '{}');
    await removeScanFiles(scanId, [projectId]);
    await assert.rejects(() => access(artifactFile));
    await assert.rejects(() => access(projectFile));
  } finally {
    if (previous === undefined) delete process.env.LOCAL_DATA_ROOT;
    else process.env.LOCAL_DATA_ROOT = previous;
    await rm(root, { recursive: true, force: true });
  }
});
