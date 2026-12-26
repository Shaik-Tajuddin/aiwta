import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { ScenarioStep, TestScenario } from '@aiwta/contracts';
import { generateProject } from '@aiwta/code-generator';
import { classifyExecutionFailure, explicitAssertionTimeoutMs } from '@aiwta/scenario-engine';
import { collectResults } from './collect-results';

const scenario = (
  title: string,
  steps: Array<Pick<ScenarioStep, 'kind' | 'expected'> & Partial<ScenarioStep>>,
): TestScenario => ({
  id: randomUUID(),
  scenarioKey: title,
  title,
  description: '',
  category: 'smoke',
  priority: 'low',
  expectedResults: [title],
  evidenceIds: ['e'],
  evidenceClass: 'observed',
  confidence: 1,
  reviewStatus: 'approved',
  risk: 'read_only',
  steps: steps.map((step) => ({
    evidenceId: 'e',
    viewportProjectIds: ['desktop-chromium'],
    ...step,
  })),
});

test('an exported project compiles, runs, and its real report is read correctly', async () => {
  // Inside this package, so that the generated project resolves the same pinned dependencies.
  const root = await fs.mkdtemp(path.join(__dirname, '..', '.test-output-'));
  process.env.LOCAL_DATA_ROOT = root;
  const server = http.createServer((_request, response) =>
    response
      .writeHead(200, { 'content-type': 'text/html' })
      .end(
        '<title>Shop</title><h1>Welcome</h1><a href="#">Home</a><a href="#">Home</a><input placeholder="City">',
      ),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const run = (script: string, args: string[], cwd: string, env = {}) =>
    new Promise<{ failed: boolean; output: string }>((resolve) => {
      execFile(
        process.execPath,
        [require.resolve(script), ...args],
        { cwd, env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...env } },
        (error, stdout, stderr) => resolve({ failed: Boolean(error), output: stdout + stderr }),
      );
    });
  try {
    const passing = scenario('Everything is visible', [
      { kind: 'title_visible', expected: 'Shop' },
      { kind: 'link_visible', expected: 'Home' },
      { kind: 'form_control_visible', expected: 'City' },
      { kind: 'button_visible', expected: 'Mobile menu', viewportProjectIds: ['mobile-chromium'] },
    ]);
    const failing = scenario('Missing heading', [
      { kind: 'heading_visible', expected: 'Not there' },
    ]);
    const { directory } = await generateProject({
      projectId: 'integration',
      scanId: 'scan',
      name: 'aiwta-integration',
      scenarios: [passing, failing],
    });

    const typecheck = await run('typescript/bin/tsc', ['--noEmit'], directory);
    assert.equal(typecheck.failed, false, typecheck.output);
    const execution = await run(
      '@playwright/test/cli',
      ['test', '--project', 'desktop-chromium'],
      directory,
      { BASE_URL: `http://${host}/`, DEV_TARGET_ALLOWLIST: host },
    );
    const report = await fs
      .readFile(path.join(directory, 'reports', 'results.json'), 'utf8')
      .catch(() => assert.fail(execution.output));
    const results = collectResults(JSON.parse(report));

    assert.deepEqual(
      results.map((item) => [item.testKey, item.projectName, item.outcome]).sort(),
      [
        [`Everything is visible [${passing.id}]`, 'desktop-chromium', 'passed'],
        [`Missing heading [${failing.id}]`, 'desktop-chromium', 'failed'],
      ],
      execution.output,
    );
    const message = results.find((item) => item.outcome === 'failed')!.error!.message;
    assert.equal(classifyExecutionFailure(message), 'LOCATOR_NOT_FOUND');
    assert.equal(explicitAssertionTimeoutMs(message), 5000);
  } finally {
    server.closeAllConnections();
    server.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('collectResults reads Playwright JSON specs nesting', () => {
  const results = collectResults({
    suites: [
      {
        title: 'generated.spec.ts',
        specs: [
          {
            title: 'Heading “404” is visible [abc]',
            tests: [
              {
                projectName: 'desktop-chromium',
                results: [{ status: 'failed', duration: 42, error: { message: 'Timeout' } }],
              },
              {
                projectName: 'mobile-chromium',
                results: [{ status: 'passed', duration: 10 }],
              },
            ],
          },
        ],
      },
    ],
  });
  assert.equal(results.length, 2);
  assert.equal(results[0]?.outcome, 'failed');
  assert.equal(results[0]?.projectName, 'desktop-chromium');
  assert.match(results[0]?.testKey || '', /Heading/);
  assert.equal(results[1]?.outcome, 'passed');
});
