import path from 'node:path'
import type { NextConfig } from 'next'

// Entorno local: si existe .env.local en la raíz del repo se carga (no pisa variables ya definidas).
// En producción las variables las entrega la plataforma y ese archivo no existe.
try {
  process.loadEnvFile(path.resolve(import.meta.dirname, '../../.env.local'))
} catch {
  /* sin .env.local: se usan las variables del entorno */
}

// Cada instalación se construye para UN estudio (STANDARDS §4): `STUDIO_SLUG` elige su carpeta en studios/.
const slug = process.env.STUDIO_SLUG ?? 'pilates-bo'
const studioDir = path.resolve(import.meta.dirname, '../../studios', slug)

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
]

const config: NextConfig = {
  reactStrictMode: true,
  agentRules: false,
  experimental: { agentUpgrade: false },
  poweredByHeader: false,
  transpilePackages: [
    '@pilates/api',
    '@pilates/db',
    '@pilates/domain',
    '@pilates/notifications',
    '@pilates/studio',
  ],
  serverExternalPackages: ['postgres', 'nodemailer'],
  turbopack: { resolveAlias: { '@studio': studioDir } },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }]
  },
}

export default config
