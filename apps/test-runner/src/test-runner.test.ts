import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { ScenarioStep, TestScenario } from '@aiwta/contracts';
import { generateProject } from '@aiwta/code-generator';
import { classifyExecutionFailure, explicitAssertionTimeoutMs } from '@aiwta/scenario-engine';
import { collectResults, countUnfinished } from './collect-results';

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
  const writes: string[] = [];
  let loads = 0;
  let packets = 0;
  const udp = createSocket('udp4').on('message', () => (packets += 1));
  await new Promise<void>((resolve) => udp.bind(0, '127.0.0.1', resolve));
  const server = http.createServer((request, response) => {
    if (request.url === '/write') writes.push(request.method!);
    if (request.url === '/') loads += 1;
    response.writeHead(200, { 'content-type': 'text/html' }).end(
      `<!doctype html><html lang="en"><title>Shop</title>
<meta name="description" content="Gear for   hikers">
<nav aria-label="Primary"><a href="#">Home</a><a href="#">Home</a><a href="/pricing?ref=1">Pricing</a>
<a href="#details">Details</a><a href="#missing">Broken jump</a></nav>
<main><h1>Welcome</h1><img alt="Tent" width="10" height="10"><input placeholder="City">
<input aria-label="Email" required>
<button aria-expanded="false" onclick="this.setAttribute('aria-expanded', this.getAttribute('aria-expanded') !== 'true')">Menu</button>
<details><summary>More</summary>Text</details>
<button aria-expanded="false">Stuck</button>
<button aria-expanded="false" onclick="this.setAttribute('aria-expanded', this.getAttribute('aria-expanded') !== 'true'); fetch('/write', { method: 'POST' }); fetch('/write'); navigator.sendBeacon('/write')">Save draft</button>
<script>if (window.RTCPeerConnection) {
  const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udp.address().port}' }] });
  peer.createDataChannel('x'); peer.createOffer().then((offer) => peer.setLocalDescription(offer)); }</script>
<h2>5 people are viewing</h2>
<button>Buy</button><button hidden>Buy</button><button hidden>Buy</button><button hidden>Buy</button>
<button aria-expanded="false" aria-controls="panel" onclick="this.setAttribute('aria-expanded', this.getAttribute('aria-expanded') !== 'true')">Broken panel</button><div id="panel" hidden>Panel</div>
<script>setTimeout(() => { throw new Error('boom'); })</script>
<div style="height:3000px"></div><h2 id="details">Details section</h2></main>`,
    );
  });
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
      // The scan saw another number.
      { kind: 'heading_visible', expected: '117 people are viewing' },
      { kind: 'link_visible', expected: 'Home' },
      { kind: 'form_control_visible', expected: 'City' },
      { kind: 'button_visible', expected: 'Mobile menu', viewportProjectIds: ['mobile-chromium'] },
    ]);
    const facts = scenario('Document facts', [
      { kind: 'heading_visible', expected: 'Welcome' },
      { kind: 'landmark_visible', expected: 'Primary', value: 'navigation' },
      { kind: 'landmark_visible', expected: 'main', value: 'main' },
      { kind: 'image_visible', expected: 'Tent' },
      { kind: 'link_target', expected: 'Pricing', value: '/pricing' },
      { kind: 'field_required', expected: 'Email' },
      { kind: 'page_language', expected: 'en' },
      { kind: 'meta_description', expected: 'Gear for hikers' },
    ]);
    const interactive = scenario('Interactions work', [
      { kind: 'button_visible', expected: 'Menu' },
      { kind: 'disclosure_toggles', expected: 'Menu' },
      { kind: 'disclosure_toggles', expected: 'More' },
      { kind: 'disclosure_toggles', expected: 'Save draft' },
      { kind: 'anchor_scrolls', expected: 'Details', value: '#details' },
    ]);
    const broken = [
      scenario('Stuck toggle', [{ kind: 'disclosure_toggles', expected: 'Stuck' }]),
      scenario('Panel stays hidden', [{ kind: 'disclosure_toggles', expected: 'Broken panel' }]),
      scenario('Buttons gone', [{ kind: 'button_visible', expected: 'Buy', minCount: 2 }]),
      scenario('Page crashes', [{ kind: 'no_script_errors', expected: 'No script errors' }]),
      scenario('Part of the description', [{ kind: 'meta_description', expected: 'Gear' }]),
      scenario('Wrong title', [{ kind: 'title_visible', expected: 'Store' }]),
      scenario('Wrong target', [{ kind: 'link_target', expected: 'Pricing', value: '/plans' }]),
      scenario('Dead anchor', [
        { kind: 'anchor_scrolls', expected: 'Broken jump', value: '#missing' },
      ]),
    ];
    const failing = scenario('Missing heading', [
      { kind: 'heading_visible', expected: 'Not there' },
    ]);
    const { directory } = await generateProject({
      projectId: 'integration',
      scanId: 'scan',
      name: 'aiwta-integration',
      scenarios: [passing, facts, interactive, failing, ...broken],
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
        ...[passing, facts, interactive].map((item) => [item, 'passed'] as const),
        ...[failing, ...broken].map((item) => [item, 'failed'] as const),
      ]
        .map(([item, outcome]) => [`${item.title} [${item.id}]`, 'desktop-chromium', outcome])
        .sort(),
      execution.output,
    );
    // An approved click must never write to the site, even when its handler tries to.
    assert.deepEqual(writes, []);
    // Read-only checks share a page: one load for each of the two workers, for each click test,
    // and for each failure, after which Playwright starts a new worker.
    assert.ok(
      loads <= 2 + 4 + results.filter((item) => item.outcome === 'failed').length,
      `${loads} page loads`,
    );
    assert.equal(packets, 0, 'WebRTC must not send past the proxy.');
    const message = results.find((item) => item.testKey.startsWith('Missing heading'))!.error!
      .message;
    assert.equal(classifyExecutionFailure(message), 'LOCATOR_NOT_FOUND');
    const category = (title: string) =>
      classifyExecutionFailure(
        results.find((item) => item.testKey.startsWith(title))!.error!.message,
      );
    // More time cannot repair these, so they must not be taken for a slow locator.
    for (const title of ['Wrong title', 'Wrong target', 'Buttons gone'])
      assert.equal(category(title), 'ASSERTION_MISMATCH', title);
    assert.equal(category('Page crashes'), 'APPLICATION_ERROR');
    assert.equal(explicitAssertionTimeoutMs(message), 5000);
  } finally {
    udp.close();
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

test('tests cut off by the time limit are counted, not reported as failures', () => {
  const report = {
    suites: [
      {
        specs: [
          { title: 'done', tests: [{ projectName: 'a', results: [{ status: 'passed' }] }] },
          { title: 'cut off', tests: [{ projectName: 'a', results: [{ status: 'interrupted' }] }] },
          { title: 'never started', tests: [{ projectName: 'a', results: [] }] },
        ],
      },
    ],
  };
  assert.deepEqual(
    collectResults(report).map((item) => item.testKey),
    ['done'],
  );
  assert.equal(countUnfinished(report), 2);
});
