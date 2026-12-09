import type { NextConfig } from 'next';

const apiOrigin = process.env.API_INTERNAL_URL || 'http://127.0.0.1:4000';
const nextConfig: NextConfig = {
  allowedDevOrigins: ['*.e2b.app'],
  transpilePackages: ['@aiwta/contracts'],
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiOrigin}/api/:path*` }];
  },
};

export default nextConfig;
