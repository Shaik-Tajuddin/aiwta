import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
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

export function isPublicAddress(address: string): boolean {
  if (!isIP(address)) return false;
  try {
    const parsed = ipaddr.parse(address);
    return parsed.range() === 'unicast';
  } catch {
    return false;
  }
}

export async function validateTargetUrl(
  input: string,
  options: TargetPolicyOptions = {},
): Promise<URL> {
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
  if (explicitlyAllowed) return url;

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
  return url;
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
