import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, promises as fs } from 'node:fs';
import { createSocket } from 'node:dgram';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { TargetPolicyError } from '@aiwta/security';
import { buildEngineScenarios } from '@aiwta/scenario-engine';
import { inspectViewport, PageLoadError } from './inspect';

const page = `<!doctype html><title>Fixture shop</title>
  <h1>Welcome</h1><h2>Write to jane@example.com</h2>
  <a href="/a">Home</a><footer><a href="/b">Home</a></footer>
  <a href="/c"><h3>Card title</h3><p>${'Long card text. '.repeat(30)}</p></a>
  <a href="/d" title="Tooltip">Pricing</a>
  <input placeholder="Your city"><label for="mail">Email address</label><input id="mail">
  <p id="leak">no leak</p>
  <script>fetch('/leak').then((r) => r.text()).then((t) => { document.title = t; }).catch(() => {});</script>`;
const pixel = 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=';
const flip = `this.setAttribute('aria-expanded', this.getAttribute('aria-expanded') !== 'true')`;
const behaviorPage = `<!doctype html><html lang="en-GB"><meta charset="utf-8"><title>Behaviors</title>
  <meta name="description" content="Fixture  description">
  <header>Top</header><nav aria-label="Primary"><a href="#contact-ü">Jump to contact</a></nav>
  <main><section><footer>Not a landmark</footer></section>
    <img alt=" Company   logo " src="${pixel}" width="40" height="40"><img alt="" src="${pixel}">
    <details><summary>Shipping details</summary><p>Two days</p></details>
    <button aria-expanded="false" onclick="${flip}">Menu</button>
    <button aria-expanded="false" onclick="${flip}; fetch('/write', { method: 'POST' }); fetch('/clicked'); navigator.sendBeacon('/write'); new Image().src = '/clicked'; setTimeout(() => fetch('/write', { method: 'POST' }), 200)">Save draft</button>
    <button aria-expanded="false" onclick="${flip}">Order 12 <span role="button" onclick="fetch('/clicked')">Delete</span></button>
    <button aria-expanded="false" onclick="location.href = '/elsewhere'">Leave</button>
    <form action="/write"><button aria-expanded="false" onclick="fetch('/clicked'); return false">Send</button></form>
    <a href="/clicked" role="button" aria-expanded="false">Elsewhere</a>
    <button aria-expanded="false" onclick="${flip}">Last menu</button>
    <div style="height: 2000px"></div><h2 id="contact-ü">Contact</h2><div style="height: 2000px"></div>
  </main><footer>Bottom</footer>`;
const oneWayPage = `<!doctype html><title>One way</title>
  <button aria-expanded="false" onclick="this.setAttribute('aria-expanded', 'true')">Open</button>`;
const rtcPage = (
  port: number,
) => `<!doctype html><title>Calls</title><h1>Calls</h1><iframe></iframe><script>
  for (const view of [window, document.querySelector('iframe').contentWindow]) {
    if (!view.RTCPeerConnection) continue;
    const peer = new view.RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${port}' }] });
    peer.createDataChannel('x');
    peer.createOffer().then((offer) => peer.setLocalDescription(offer));
  }</script>`;
// Like many marketing sites: a section is only there while it is in view.
const revealPage = `<!doctype html><meta name="viewport" content="width=device-width"><title>Reveal</title><style>body{margin:0}section{height:100vh}</style>
  ${['rgb(200,0,0)', 'rgb(0,200,0)', 'rgb(0,0,200)'].map((color) => `<section><div style="height:100%;background:${color};visibility:hidden"></div></section>`).join('')}
  <script>const seen = new IntersectionObserver((items) => items.forEach((item) => {
    item.target.firstChild.style.visibility = item.intersectionRatio > 0.5 ? 'visible' : 'hidden';
  }), { threshold: [0, 0.5, 1] }); document.querySelectorAll('section').forEach((s) => seen.observe(s));</script>`;
let rtcPort = 0;
let oneWayLoads = 0;
let writes: string[] = [];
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
    else if (request.url === '/behaviors')
      response.writeHead(200, { 'content-type': 'text/html' }).end(behaviorPage);
    else if (request.url === '/tall')
      response
        .writeHead(200, { 'content-type': 'text/html' })
        .end(
          '<!doctype html><meta name="viewport" content="width=device-width"><title>Tall</title><h1>Tall</h1><div style="height:12000px"></div>',
        );
    else if (request.url === '/reveal')
      response.writeHead(200, { 'content-type': 'text/html' }).end(revealPage);
    else if (request.url === '/rtc')
      response.writeHead(200, { 'content-type': 'text/html' }).end(rtcPage(rtcPort));
    else if (request.url === '/one-way') {
      oneWayLoads += 1;
      response.writeHead(200, { 'content-type': 'text/html' }).end(oneWayPage);
    } else if (request.url === '/write' || request.url === '/clicked') {
      writes.push(`${request.method} ${request.url}`);
      response.end('ok');
    } else if (request.url === '/down')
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
      assert.equal(model.scriptErrorCount, 0);
      assert.equal(model.elements.find((item) => item.accessibleName === 'Home')!.matchCount, 2);
      assert.ok(model.elements.every((element) => (element.accessibleName ?? '').length <= 200));
      const offered = buildEngineScenarios({ observations: [model] }).map(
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
    `${id}: captures document facts and records only clicks that were proven`,
    { skip: !installed && 'browser not installed' },
    async () => {
      writes = [];
      const { model } = await inspectViewport('scan-test', `${origin}/behaviors`, id, policy);
      assert.equal(model.language, 'en-GB');
      assert.equal(model.metaDescription, 'Fixture description');
      assert.deepEqual(
        model.images.map((image) => [image.alt, image.locatorVerified]),
        [['Company logo', true]],
      );
      assert.deepEqual(
        model.landmarks.map((item) => [item.role, item.label, item.locatorVerified]),
        [
          ['banner', undefined, true],
          ['navigation', 'Primary', true],
          ['main', undefined, true],
          ['contentinfo', undefined, true],
        ],
      );
      assert.deepEqual(
        Object.fromEntries(
          model.elements.map((element) => [element.accessibleName, element.behavior]),
        ),
        {
          'Jump to contact': 'scrolls_to_anchor',
          'Shipping details': 'toggles',
          Menu: 'toggles',
          'Save draft': 'toggles',
          'Order 12 Delete': undefined,
          Delete: undefined,
          Leave: undefined,
          Send: undefined,
          Elsewhere: undefined,
          'Last menu': 'toggles',
        },
      );
      assert.equal(model.elements[0]?.anchor, '#contact-ü');
      assert.equal(model.finalUrl, `${origin}/behaviors`);
      assert.deepEqual(model.consoleIssues, []);
      assert.deepEqual(writes, []);
    },
  );
  test(
    `${id}: a click that cannot be undone is not recorded, and only a copy of the page is clicked`,
    { skip: !installed && 'browser not installed' },
    async () => {
      oneWayLoads = 0;
      const { model } = await inspectViewport('scan-test', `${origin}/one-way`, id, policy);
      assert.equal(model.elements[0]?.behavior, undefined);
      assert.equal(oneWayLoads, 2);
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
    `${id}: the screenshot shows sections that appear only while in view`,
    { skip: !installed && 'browser not installed' },
    async () => {
      const { screenshotArtifact } = await inspectViewport(
        'scan-test',
        `${origin}/reveal`,
        id,
        policy,
      );
      const file = path.join(root, 'artifacts', screenshotArtifact!.storageKey);
      const browser = await chromium.launch();
      try {
        const sheet = await browser.newPage();
        await sheet.setContent(
          `<img src="data:image/png;base64,${(await fs.readFile(file)).toString('base64')}">`,
        );
        const colors = await sheet.evaluate(async () => {
          const image = document.querySelector('img')!;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0);
          return [1, 3, 5].map((part) => {
            const [red, green, blue] = context.getImageData(
              50,
              (canvas.height * part) / 6,
              1,
              1,
            ).data;
            return red! > 150 && green! < 80
              ? 'red'
              : green! > 150 && red! < 80
                ? 'green'
                : blue! > 150 && red! < 80
                  ? 'blue'
                  : 'empty';
          });
        });
        assert.deepEqual(colors, ['red', 'green', 'blue']);
        // As wide as the device, so phone pictures are not laid out like a desktop page.
        const width = await sheet.evaluate(() => document.querySelector('img')!.naturalWidth);
        assert.equal(width, id === 'mobile-webkit' ? 1170 : 1440);
      } finally {
        await browser.close();
      }
    },
  );
  test(
    `${id}: a very tall page still gets a screenshot`,
    { skip: !installed && 'browser not installed' },
    async () => {
      const { screenshotArtifact } = await inspectViewport(
        'scan-test',
        `${origin}/tall`,
        id,
        policy,
      );
      assert.ok(screenshotArtifact);
    },
  );
  test(
    `${id}: WebRTC cannot send past the proxy`,
    { skip: !installed && 'browser not installed' },
    async () => {
      let packets = 0;
      const socket = createSocket('udp4').on('message', () => (packets += 1));
      await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve));
      rtcPort = socket.address().port;
      try {
        await inspectViewport('scan-test', `${origin}/rtc`, id, policy);
        assert.equal(packets, 0);
      } finally {
        socket.close();
      }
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
