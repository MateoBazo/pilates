import { defineConfig, devices } from '@playwright/test'

/**
 * E2E contra el entorno LOCAL (`pnpm local:up && pnpm local:seed`). Usa el buzón Mailpit para leer los
 * códigos, igual que una persona leería su correo. Los tests no se pisan: cada uno usa sus propios correos.
 */
export default defineConfig({
  testDir: './e2e',
  globalTeardown: './e2e/teardown.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3000',
    locale: 'es-BO',
    timezoneId: 'America/La_Paz',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:3000',
    reuseExistingServer: true,
    timeout: 120_000,
  },
})
