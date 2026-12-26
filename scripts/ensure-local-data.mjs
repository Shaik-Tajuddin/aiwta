#!/usr/bin/env node
/**
 * Ensure .local/{artifacts,projects,private} exist and are writable by
 * Docker workers (pwuser) on Docker Desktop bind mounts.
 *
 * On Windows, host-created dirs can appear inside Linux containers as owned by
 * another uid with mode 755, which blocks the container user. Granting Everyone FullControl
 * makes Docker Desktop expose them as 0777.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const localRoot = join(root, '.local');
const subdirs = ['artifacts', 'projects', 'private'];

mkdirSync(localRoot, { recursive: true });

for (const name of subdirs) {
  const dir = join(localRoot, name);
  mkdirSync(dir, { recursive: true, mode: 0o777 });
  try {
    chmodSync(dir, 0o777);
  } catch {
    // Windows/bind mounts may ignore chmod; ACL grant below covers Desktop.
  }
  if (process.platform === 'win32') {
    const result = spawnSync(
      'icacls',
      [dir, '/grant', '*S-1-1-0:(OI)(CI)F'],
      { cwd: root, encoding: 'utf8' },
    );
    if (result.status !== 0) {
      console.warn(
        `Warning: could not grant Everyone ACL on ${name}: ${result.stderr || result.stdout || 'unknown error'}`,
      );
    }
  }
}

if (!existsSync(localRoot)) {
  console.error('Failed to create .local data root.');
  process.exit(1);
}

console.log('Ensured .local/artifacts, .local/projects, .local/private are present.');
