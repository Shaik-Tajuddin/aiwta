#!/usr/bin/env node
/**
 * One-shot local bootstrap: ensure .env, bring up infra + workers, migrate/seed, then run dev.
 * Usage: corepack pnpm start
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = join(root, '.env');
const envExamplePath = join(root, '.env.example');

function run(label, command, args) {
  console.log(`\n→ ${label}`);
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    shell: true,
    env: process.env,
  });
  if (result.status !== 0) {
    console.error(`\n✗ Failed: ${label} (exit ${result.status ?? 'unknown'})`);
    process.exit(result.status ?? 1);
  }
}

if (!existsSync(envPath)) {
  if (!existsSync(envExamplePath)) {
    console.error('Missing .env and .env.example. Cannot start.');
    process.exit(1);
  }
  copyFileSync(envExamplePath, envPath);
  console.log('Created .env from .env.example — edit secrets/AI settings if needed.');
}

run('infra:up (postgres, redis, golden-site)', 'corepack', ['pnpm', 'infra:up']);
run('db:generate', 'corepack', ['pnpm', 'db:generate']);
run('db:migrate', 'corepack', ['pnpm', 'db:migrate']);
run('db:seed', 'corepack', ['pnpm', 'db:seed']);
run('ensure .local data dirs for Docker workers', 'node', ['scripts/ensure-local-data.mjs']);
run('workers:up (browser-worker, test-runner)', 'corepack', ['pnpm', 'workers:up']);

console.log('\n→ Starting web + API (http://localhost:3000)\n');
const dev = spawnSync('corepack', ['pnpm', 'dev'], {
  cwd: root,
  stdio: 'inherit',
  shell: true,
  env: process.env,
});
process.exit(dev.status ?? 1);
