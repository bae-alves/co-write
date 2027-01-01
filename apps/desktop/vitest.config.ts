import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const ci = !!process.env['CI']

export default defineConfig({
  resolve: { alias: { '@': resolve('src/renderer/src') } },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    // Stylesheets are empty in tests, but for those that are read: by formulas-style.test.ts and as text.
    css: { include: [/katex/, /\?raw$/] },
    // Measuring coverage makes the tests a few times slower, and more so when they all run at once.
    testTimeout: ci ? 30_000 : 5_000,
    // In CI, or with `--coverage`. A little below what there was in December 2026: raise them, never lower them.
    coverage: {
      enabled: ci,
      include: ['src/**/*.{ts,tsx}'],
      reporter: ['text-summary'],
      thresholds: { lines: 86, statements: 85, branches: 83, functions: 77 },
    },
  },
})
