import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
          exclude: [
            '**/*.integration.test.ts',
            '**/*.concurrency.test.ts',
            '**/*.studios.test.ts',
            '**/node_modules/**',
          ],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['packages/*/src/**/*.integration.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 120_000,
        },
      },
      {
        test: {
          name: 'studios',
          include: ['packages/*/src/**/*.studios.test.ts'],
        },
      },
      {
        test: {
          name: 'concurrency',
          include: ['packages/*/src/**/*.concurrency.test.ts'],
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/domain/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/index.ts'],
      // Piso del STANDARDS §11.2 para packages/domain
      thresholds: { lines: 95, branches: 95, functions: 95, statements: 95 },
    },
  },
})
