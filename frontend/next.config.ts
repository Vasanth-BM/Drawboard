import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // Standalone output emits a self-contained server bundle containing only the
  // modules actually imported — what keeps the Docker image at ~40 MB rather
  // than ~400 MB.
  //
  // Enabled only for container builds. Vercel does its own output tracing and
  // ignores `.next/standalone`, so leaving this on there just makes every build
  // slower for a directory nothing reads.
  output: process.env.DOCKER_BUILD === '1' ? 'standalone' : undefined,

  poweredByHeader: false,
  compress: true,

  eslint: {
    // Linting is a separate CI step; failing the build on a style rule would
    // block a deploy for a reason that has nothing to do with correctness.
    ignoreDuringBuilds: true,
  },

  experimental: {
    // Fabric.js is a large CJS bundle — keeping it out of the server compile
    // avoids pulling a canvas implementation into the Node runtime.
    optimizePackageImports: ['lucide-react'],
  },

  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
