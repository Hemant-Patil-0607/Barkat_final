import type { NextConfig } from 'next'
import path from 'path'

/**
 * Security headers for the web console.
 *
 * BARKAT processes payments by manual entry and direct UPI/VPA only - there is
 * no third-party checkout script on any page. The app talks to the API origin
 * from NEXT_PUBLIC_API_URL (build-time) or the runtime `barkat_api_url`
 * override, so those origins must be allowed explicitly.
 * 'unsafe-inline' is required for Next.js' inline bootstrap script and antd's
 * injected styles; there is no 'unsafe-eval' in production.
 */
const isDev = process.env.NODE_ENV !== 'production'
const apiOrigin = (() => {
  const raw = process.env.NEXT_PUBLIC_API_URL
  if (!raw) return null
  try { return new URL(raw).origin } catch { return null }
})()

const connectSrc = [
  "'self'",
  ...(apiOrigin ? [apiOrigin] : []),
  ...(isDev ? ["'unsafe-eval'", 'ws://localhost:*', 'ws://127.0.0.1:*', 'http://localhost:*', 'http://127.0.0.1:*'] : [])
].join(' ')

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src ${connectSrc}`,
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ')

const nextConfig: NextConfig = {
  reactStrictMode: false,
  turbopack: {
    root: path.resolve(__dirname, '..'),
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: contentSecurityPolicy },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          ...(isDev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }])
        ],
      },
    ]
  },
}

export default nextConfig
