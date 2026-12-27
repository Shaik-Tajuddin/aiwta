import { NextResponse, type NextRequest } from 'next/server';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

async function sameText(left: string, right: string) {
  const digest = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(left), digest(right)]);
  return a.reduce((difference, byte, index) => difference | (byte ^ b[index]!), 0) === 0;
}

/** Protects the pages and the proxied API. Without APP_PASSWORD, the app serves this machine only. */
export async function middleware(request: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (!password) {
    const host = (request.headers.get('host') ?? '').replace(/:\d+$/, '');
    // Clients choose the Host header, so a published port (WEB_BIND) needs a password whatever the header says.
    if (LOOPBACK.has(host) && LOOPBACK.has(process.env.WEB_BIND || '127.0.0.1'))
      return NextResponse.next();
    return new NextResponse('Set APP_PASSWORD before opening this app from another address.', {
      status: 403,
    });
  }
  const [scheme, encoded] = (request.headers.get('authorization') ?? '').split(' ');
  if (scheme === 'Basic' && encoded) {
    let decoded = '';
    try {
      decoded = new TextDecoder().decode(
        Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)),
      );
    } catch {
      /* malformed header: ask again */
    }
    if (await sameText(decoded.slice(decoded.indexOf(':') + 1), password))
      return NextResponse.next();
  }
  return new NextResponse('Sign in required.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="AI Web Test Architect", charset="UTF-8"' },
  });
}
