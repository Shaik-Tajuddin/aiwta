import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, promises as fs } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { TargetPolicyError } from '@aiwta/security';
import { buildMockScenarios } from '@aiwta/scenario-engine';
import { inspectViewport, PageLoadError } from './inspect';

const page = `<!doctype html><title>Fixture shop</title>
  <h1>Welcome</h1><h2>Write to jane@example.com</h2>
  <a href="/a">Home</a><footer><a href="/b">Home</a></footer>
  <a href="/c"><h3>Card title</h3><p>${'Long card text. '.repeat(30)}</p></a>
  <a href="/d" title="Tooltip">Pricing</a>
  <input placeholder="Your city"><label for="mail">Email address</label><input id="mail">
  <p id="leak">no leak</p>
  <script>fetch('/leak').then((r) => r.text()).then((t) => { document.title = t; }).catch(() => {});</script>`;
let allowed: http.Server;
let internal: http.Server;
let origin: string;
let policy: { allowlist: string };
let root: string;
let internalHits = 0;
const listen = (server: http.Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)),
  );

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'aiwta-inspect-'));
  process.env.LOCAL_DATA_ROOT = root;
  internal = http.createServer((_request, response) => {
    internalHits += 1;
    response.setHeader('access-control-allow-origin', '*');
    response.end('INTERNAL SECRET');
  });
  const internalPort = await listen(internal);
  allowed = http.createServer((request, response) => {
    if (request.url === '/redirect' || request.url === '/leak')
      response.writeHead(302, { location: `http://127.0.0.1:${internalPort}/` }).end();
    else if (request.url === '/loop')
      response
        .writeHead(200, { 'content-type': 'text/html' })
        .end(
          '<h1>Loop</h1><script>addEventListener("DOMContentLoaded", () => setTimeout(() => { for (;;); }))</script>',
        );
    else if (request.url === '/down')
      response.writeHead(503, { 'content-type': 'text/html' }).end('<h1>Service Unavailable</h1>');
    else response.writeHead(200, { 'content-type': 'text/html' }).end(page);
  });
  const port = await listen(allowed);
  origin = `http://127.0.0.1:${port}`;
  policy = { allowlist: `127.0.0.1:${port}` };
});
after(async () => {
  allowed.close();
  internal.close();
  await fs.rm(root, { recursive: true, force: true });
});

for (const [id, engine] of [
  ['desktop-chromium', chromium],
  ['mobile-webkit', webkit],
] as const) {
  const installed = existsSync(engine.executablePath()) || id === 'desktop-chromium';
  test(
    `${id}: captures evidence and offers only checks that hold`,
    { skip: !installed && 'browser not installed' },
    async () => {
      const { model } = await inspectViewport('scan-test', `${origin}/`, id, policy);
      assert.equal(model.pageStatus, 'loaded');
      assert.ok(model.elements.every((element) => (element.accessibleName ?? '').length <= 200));
      const offered = buildMockScenarios({ observations: [model] }).map(
        (item) => item.steps[0]!.expected,
      );
      for (const name of ['Welcome', 'Home', 'Pricing', 'Your city', 'Email address'])
        assert.ok(offered.includes(name), `${name} missing from ${offered.join(', ')}`);
      assert.ok(
        !offered.some(
          (name) => name.includes('redacted') || name.includes('Long card') || name === 'Tooltip',
        ),
      );
    },
  );
  test(
    `${id}: redirects cannot reach a blocked address`,
    { skip: !installed && 'browser not installed' },
    async () => {
      await assert.rejects(
        () => inspectViewport('scan-test', `${origin}/redirect`, id, policy),
        TargetPolicyError,
      );
      assert.equal(internalHits, 0);
    },
  );
  test(
    `${id}: a page stuck in a script is stopped`,
    { skip: !installed && 'browser not installed' },
    async () => {
      await assert.rejects(
        () => inspectViewport('scan-test', `${origin}/loop`, id, policy, 6000),
        /did not finish within 6 seconds/,
      );
    },
  );
  test(
    `${id}: an error page fails the scan`,
    { skip: !installed && 'browser not installed' },
    async () => {
      await assert.rejects(
        () => inspectViewport('scan-test', `${origin}/down`, id, policy),
        (error) => error instanceof PageLoadError && /503/.test(error.message),
      );
    },
  );
}
