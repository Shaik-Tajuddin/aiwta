import path from 'node:path';
import type { NextConfig } from 'next';

// Next.js fixes rewrites at build time, so set API_INTERNAL_URL when building an image, not when starting it.
const apiOrigin = process.env.API_INTERNAL_URL || 'http://127.0.0.1:4000';
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Set by the Docker build only: tracing pnpm symlinks needs extra rights on Windows hosts.
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? {
        output: 'standalone' as const,
        outputFileTracingRoot: path.join(__dirname, '../..'),
        // Build tools and native image optimising: unused at run time (no next/image).
        images: { unoptimized: true },
        outputFileTracingExcludes: {
          '*': ['@img+*', 'sharp@*', 'typescript@*', 'webpack@*', 'esbuild@*', '@esbuild+*'].map(
            (name) => `../../node_modules/.pnpm/${name}/**`,
          ),
        },
      }
    : {}),
  transpilePackages: ['@aiwta/contracts'],
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }];
  },
};

export default nextConfig;
