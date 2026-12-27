import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { middleware } from './middleware';

const status = async (host: string, authorization?: string) =>
  (
    await middleware(
      new NextRequest(`http://${host}/api/v1/scans`, {
        headers: { host, ...(authorization ? { authorization } : {}) },
      }),
    )
  ).status;
const basic = (password: string) =>
  `Basic ${Buffer.from(`anyone:${password}`, 'utf8').toString('base64')}`;

afterEach(() => {
  delete process.env.APP_PASSWORD;
  delete process.env.WEB_BIND;
});

test('without a password, only this machine gets in', async () => {
  assert.equal(await status('localhost:3000'), 200);
  assert.equal(await status('127.0.0.1:3000'), 200);
  assert.equal(await status('attacker.example:3000'), 403);
  // The Host header can be forged, so a published port is refused whatever it says.
  process.env.WEB_BIND = '0.0.0.0';
  assert.equal(await status('localhost:3000'), 403);
});

test('with a password, every request needs it', async () => {
  process.env.APP_PASSWORD = 'pässword:with-colon';
  process.env.WEB_BIND = '0.0.0.0';
  assert.equal(await status('localhost:3000'), 401);
  assert.equal(await status('localhost:3000', basic('wrong')), 401);
  assert.equal(await status('localhost:3000', basic('')), 401);
  assert.equal(await status('localhost:3000', 'Basic %%%'), 401);
  assert.equal(await status('app.example', basic('pässword:with-colon')), 200);
});
