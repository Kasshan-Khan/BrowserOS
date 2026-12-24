// Plain JavaScript: Next.js would load the whole TypeScript compiler to read a
// .ts config, every time the server starts

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Native modules that must run server-side only
  serverExternalPackages: ['argon2', 'ioredis', '@prisma/client', 'prisma', 'socket.io', '@socket.io/redis-adapter', 'yjs'],

  // Webpack configuration to handle node: scheme
  webpack: (config, { isServer }) => {
    if (!isServer) {
      // Don't bundle server-only modules on the client
      config.resolve = config.resolve || {};
      config.resolve.fallback = {
        ...config.resolve.fallback,
        net: false,
        tls: false,
        fs: false,
        dns: false,
        child_process: false,
        readline: false,
      };
    }
    return config;
  },

  // Security headers
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(self), geolocation=()',
          },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-eval' 'unsafe-inline'",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self'",
              "connect-src 'self' ws: wss:",
              "frame-ancestors 'self'",
            ].join('; '),
          },
        ],
      },
      {
        source: '/api/proxy(.*)',
        headers: [
          {
            // Keep in sync with PROXY_CSP in app/api/proxy/route.ts.
            // `sandbox` gives proxied pages an opaque origin so their scripts
            // can never act as this app.
            key: 'Content-Security-Policy',
            value: "sandbox allow-scripts allow-forms allow-popups; default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; frame-ancestors 'self'",
          },
        ],
      },
      {
        // Where programs run (see lib/run/program.ts). An opaque origin without
        // the user's session, that can only load the program runner itself and
        // the Python runtime: programs have no network access.
        source: '/sandbox/run.html',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: [
              'sandbox allow-scripts',
              "default-src 'none'",
              "script-src 'self' https://cdn.jsdelivr.net/pyodide/ blob: 'unsafe-eval'",
              'worker-src blob:',
              'connect-src https://cdn.jsdelivr.net/pyodide/',
              "frame-ancestors 'self'",
            ].join('; '),
          },
        ],
      },
      {
        // Previews of the user's web pages: like any other website, but with
        // an opaque origin so their scripts can never act as this app.
        source: '/sandbox/preview.html',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "sandbox allow-scripts allow-forms allow-modals; default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; frame-ancestors 'self'",
          },
        ],
      },
      {
        // Uploaded files (only images, PDF, audio, video and plain text are
        // ever served inline). No scripts or connections at all; framed only
        // by the file viewer. Not sandboxed: Chrome will not show PDFs then.
        source: '/api/fs/:nodeId/download',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'",
          },
        ],
      },
    ];
  },

  // Image configuration
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
    ],
  },

  // Experimental features
  experimental: {
    // Load a route when it is first used, not all of them at the start: the free
    // plan has little processor time, and someone is waiting for the first page
    preloadEntriesOnStart: false,
    // Enable server actions
    serverActions: {
      allowedOrigins: ['localhost:3000'],
    },
  },
};

export default nextConfig;
