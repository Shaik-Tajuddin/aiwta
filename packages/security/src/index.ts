import { lookup } from 'node:dns/promises';
import http from 'node:http';
import { connect, isIP, type AddressInfo, type Socket } from 'node:net';
import ipaddr from 'ipaddr.js';

export class TargetPolicyError extends Error {
  readonly code = 'TARGET_URL_BLOCKED';
  constructor(message: string) {
    super(message);
    this.name = 'TargetPolicyError';
  }
}

export interface TargetPolicyOptions {
  allowlist?: string;
}

function listFrom(value = ''): Set<string> {
  return new Set(
    value
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean),
  );
}

// ipaddr.js calls these unicast, but they lead inside: Azure's host service, old site-local IPv6 and local NAT64.
const INTERNAL_RANGES = ['168.63.129.16/32', 'fec0::/10', '64:ff9b:1::/48'].map((range) =>
  ipaddr.parseCIDR(range),
);

export function isPublicAddress(address: string): boolean {
  if (!isIP(address)) return false;
  try {
    const parsed = ipaddr.parse(address);
    return (
      parsed.range() === 'unicast' &&
      !INTERNAL_RANGES.some(
        ([base, bits]) => parsed.kind() === base.kind() && parsed.match(base, bits),
      )
    );
  } catch {
    return false;
  }
}

export async function validateTargetUrl(
  input: string,
  options: TargetPolicyOptions = {},
): Promise<URL> {
  return (await resolveTarget(input, options)).url;
}

/** Validates a URL and returns the address to connect to, so that a second DNS lookup cannot change the answer. */
async function resolveTarget(
  input: string,
  options: TargetPolicyOptions,
): Promise<{ url: URL; address: string }> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new TargetPolicyError('Enter a valid absolute URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol))
    throw new TargetPolicyError('Only HTTP and HTTPS targets are supported.');
  if (url.username || url.password)
    throw new TargetPolicyError('URLs containing embedded credentials are not allowed.');
  if (url.port && !/^\d+$/.test(url.port))
    throw new TargetPolicyError('The target port is invalid.');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const hostPort = `${host}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`;
  const configured = listFrom(options.allowlist ?? process.env.DEV_TARGET_ALLOWLIST ?? '');
  const explicitlyAllowed = configured.has(hostPort);
  const isLocalName =
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === 'host.docker.internal' ||
    host === 'golden-site';
  if (isLocalName && !explicitlyAllowed)
    throw new TargetPolicyError(
      'Local targets are blocked unless the exact host/port is allowlisted.',
    );
  if (explicitlyAllowed) return { url, address: host };

  const literalVersion = isIP(host);
  const addresses = literalVersion
    ? [{ address: host }]
    : await lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (addresses.length === 0)
    throw new TargetPolicyError('The target hostname did not resolve to an address.');
  for (const result of addresses) {
    if (!isPublicAddress(result.address))
      throw new TargetPolicyError(
        'The target resolves to a private, reserved, or non-routable address.',
      );
  }
  // Prefer IPv4: containers often have no IPv6 route.
  return {
    url,
    address: (addresses.find((result) => isIP(result.address) === 4) ?? addresses[0]!).address,
  };
}

export interface EgressProxy {
  url: string;
  /** Closes every connection and refuses new ones until `resume`. */
  pause: () => void;
  resume: () => void;
  close: () => Promise<void>;
}

/** Forward proxy for the browser. It sees every connection, including redirects, subresources and WebSockets. */
export async function startEgressProxy(
  options: TargetPolicyOptions & { onBlocked?: (host: string) => void } = {},
): Promise<EgressProxy> {
  const sockets = new Set<Socket>();
  let paused = false;
  const resolveOpen = async (target: string) => {
    if (paused) throw new TargetPolicyError('The network is paused.');
    const resolved = await resolveTarget(target, options);
    if (paused) throw new TargetPolicyError('The network is paused.');
    return resolved;
  };
  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
  };
  const server = http.createServer(async (request, response) => {
    let target: { url: URL; address: string };
    try {
      target = await resolveOpen(request.url ?? '');
    } catch {
      options.onBlocked?.(hostOf(request.url ?? ''));
      response.writeHead(403, { 'content-type': 'text/plain' }).end('Blocked by target policy.');
      return;
    }
    // The browser may have disconnected during the DNS lookup.
    if (response.destroyed) return;
    const {
      'proxy-connection': _proxyConnection,
      'proxy-authorization': _proxyAuthorization,
      ...headers
    } = request.headers;
    const upstream = http.request(
      {
        host: target.address,
        port: target.url.port || 80,
        method: request.method,
        path: `${target.url.pathname}${target.url.search}`,
        headers,
        agent: false,
      },
      (result) => {
        // The target controls these values, and Node.js throws on invalid ones.
        try {
          response.writeHead(result.statusCode ?? 502, result.rawHeaders);
        } catch {
          result.destroy();
          response.destroy();
          return;
        }
        result.pipe(response);
        result.on('error', () => response.destroy());
      },
    );
    upstream.on('socket', track);
    upstream.on('error', () => {
      if (response.headersSent) response.destroy();
      else response.writeHead(502).end();
    });
    response.on('close', () => upstream.destroy());
    request.pipe(upstream);
  });
  server.on('connection', track);
  server.on('connect', async (request: http.IncomingMessage, client: Socket, head: Buffer) => {
    client.on('error', () => client.destroy());
    try {
      const { url, address } = await resolveOpen(`https://${request.url}`);
      if (client.destroyed) return;
      const upstream = connect(Number(url.port || 443), address, () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        upstream.write(head);
        upstream.pipe(client).pipe(upstream);
      });
      track(upstream);
      upstream.on('close', () => client.destroy());
      client.on('close', () => upstream.destroy());
    } catch {
      options.onBlocked?.(hostOf(`https://${request.url}`));
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    pause: () => {
      paused = true;
      for (const socket of sockets) socket.destroy();
    },
    resume: () => {
      paused = false;
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        for (const socket of sockets) socket.destroy();
      }),
  };
}

function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return 'invalid-url';
  }
}

export function normalizeUrlForDisplay(value: string): string {
  try {
    const url = new URL(value);
    url.username = '';
    url.password = '';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return '[invalid-url]';
  }
}
