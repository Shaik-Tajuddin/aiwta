import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { isPublicAddress, startEgressProxy, validateTargetUrl, TargetPolicyError } from './index';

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

test('egress proxy reaches allowlisted hosts and refuses private ones, for HTTP and CONNECT', async () => {
  const origin = http.createServer((_request, response) => response.end('origin'));
  await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${(origin.address() as AddressInfo).port}`;
  const send = (proxyUrl: string, method: string, path: string) =>
    new Promise<number>((resolve, reject) => {
      const request = http.request(proxyUrl, { method, path, agent: false });
      request.on('response', (response) => {
        response.resume();
        resolve(response.statusCode!);
      });
      request.on('connect', (response, socket) => {
        socket.destroy();
        resolve(response.statusCode!);
      });
      request.on('error', reject).end();
    });
  const blocked: string[] = [];
  const open = await startEgressProxy({ allowlist: host });
  const closed = await startEgressProxy({
    allowlist: '',
    onBlocked: (value) => blocked.push(value),
  });
  try {
    assert.equal(await send(open.url, 'GET', `http://${host}/`), 200);
    assert.equal(await send(open.url, 'CONNECT', host), 200);
    assert.equal(await send(closed.url, 'GET', `http://${host}/`), 403);
    assert.equal(await send(closed.url, 'CONNECT', host), 403);
    assert.deepEqual(blocked, [host, host]);
  } finally {
    await open.close();
    await closed.close();
    origin.closeAllConnections();
    origin.close();
  }
});

test('pausing the egress proxy closes open tunnels and refuses new ones until it resumes', async () => {
  const origin = http.createServer((_request, response) => response.end('origin'));
  await new Promise<void>((resolve) => origin.listen(0, '127.0.0.1', resolve));
  const host = `127.0.0.1:${(origin.address() as AddressInfo).port}`;
  const proxy = await startEgressProxy({ allowlist: host });
  const tunnel = () =>
    new Promise<{ status: number; closed: Promise<void> }>((resolve, reject) => {
      const request = http.request(proxy.url, { method: 'CONNECT', path: host, agent: false });
      request.on('connect', (response, socket) => {
        socket.on('error', () => undefined).resume();
        const closed = new Promise<void>((done) => socket.once('close', () => done()));
        resolve({ status: response.statusCode!, closed });
      });
      request.on('error', reject).end();
    });
  try {
    const open = await tunnel();
    assert.equal(open.status, 200);
    proxy.pause();
    await open.closed;
    assert.equal((await tunnel()).status, 403);
    proxy.resume();
    assert.equal((await tunnel()).status, 200);
  } finally {
    await proxy.close();
    origin.closeAllConnections();
    origin.close();
  }
});

test('refuses internal ranges that look like public addresses', () => {
  for (const address of ['168.63.129.16', 'fec0::1', '64:ff9b:1::a00:1'])
    assert.equal(isPublicAddress(address), false, address);
  for (const address of ['168.63.129.17', '2606:4700::1111'])
    assert.equal(isPublicAddress(address), true, address);
});
