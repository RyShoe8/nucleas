import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["billing-engine"],
  reactCompiler: true,
  turbopack: {},
  // These browser programs are served as static files. Dynamic upload cleanup
  // otherwise traces all of public/ into server functions, including their WASM.
  outputFileTracingIncludes: {
    '/api/os/gam/{read,changes}': ['./vendor/gam/runtime/dist/oauth-worker.mjs','./vendor/gam/runtime/catalog/**','./vendor/gam/runtime/data/**','./vendor/gam/runtime/LICENSE'],
  },
  outputFileTracingExcludes: {
    '/*': [
      './public/video-studio/**/*',
      './public/animation-studio/**/*',
      './public/three-d/js/**/*',
      './public/three-d/vendor/**/*',
      './public/ffmpeg/**/*',
    ],
  },
  images: {
    remotePatterns: [],
    // Allow images from uploads directory
    unoptimized: false,
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
          {
            key: 'Content-Security-Policy',
            value:
              "default-src 'self'; img-src 'self' data: https: blob:; media-src 'self' data: https: blob:; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.cookie-script.com https://www.googletagmanager.com https://www.google-analytics.com https://analytics.ahrefs.com https://www.google.com https://www.gstatic.com; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: https: wss:; frame-src 'self' https://www.google.com https://www.gstatic.com; frame-ancestors 'none'; base-uri 'self';",
          },
        ],
      },
      {
        // Only the two documents that host Meetings may request a camera.
        // Keep policies disjoint so a second camera=() cannot veto the prompt.
        source: '/:path((?!os(?:/desktop)?/?$).*)',
        headers: [{ key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' }],
      },
      ...['/os', '/os/desktop'].map(source => ({
        source,
        headers: [{ key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=()' }],
      })),
      {
        source: '/three-d/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self' blob:; img-src 'self' data: blob:; style-src 'self'; connect-src 'self' blob:; frame-ancestors 'self'; base-uri 'none'; object-src 'none'" },
        ],
      },
      {
        source: '/animation-studio/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; img-src 'self' data: blob: https://rigby2d.com; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self' https://rigby2d.com https://huggingface.co https://*.huggingface.co https://*.hf.co; frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
        ],
      },
      {
        source: '/video-studio/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self' blob:; img-src 'self' data: blob:; media-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob:; frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
        ],
      },
      {
        source: '/video-studio/render-host.html',
        headers: [{ key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; frame-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob: https://s3.rogly.net https://huggingface.co https://*.huggingface.co https://*.hf.co; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'" }],
      },
    ];
  },
};

export default nextConfig;
