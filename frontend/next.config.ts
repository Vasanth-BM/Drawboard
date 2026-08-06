import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // Emits a self-contained server bundle with only the modules actually
  // imported, which is what keeps the production image small enough to be worth
  // shipping (~200 MB with node_modules, ~40 MB standalone).
  output: 'standalone',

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
