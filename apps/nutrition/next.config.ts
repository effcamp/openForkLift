import type { NextConfig } from 'next'
import { readFileSync } from 'node:fs'

// Settings shows this version. The on-phone build sets its own (the app's, from mobile/package.json).
let version = '0.0.0'
try { version = JSON.parse(readFileSync(`${process.cwd()}/package.json`, 'utf8')).version } catch {}

const nextConfig: NextConfig = {
  output: 'standalone',
  env: { NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION ?? version },
  poweredByHeader: false,
  // Type checking runs in `npm run typecheck` (TypeScript 7, `tsc`), which `npm run build` runs
  // first. next build's own checker would use the TypeScript 6 API package that `typescript` points
  // to for typescript-eslint, and repeat the same check about 5 times slower.
  typescript: { ignoreBuildErrors: true },
  // Upgrade reminders in next dev/build and the default for `next upgrade --agent` (security advisories only).
  experimental: { agentUpgrade: 'security' },
  // Native / WASM packages are loaded from node_modules at runtime instead of being bundled.
  serverExternalPackages: ['web-push', 'sharp', '@electric-sql/pglite', 'postgres'],
  async redirects() {
    return [{ source: '/insights', destination: '/stats', permanent: true }]
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
        ],
      },
    ]
  },
}

export default nextConfig
