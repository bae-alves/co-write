import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@': resolve('src/renderer/src') } },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    // Stylesheets are empty in tests; formulas-style.test.ts reads this one.
    css: { include: [/katex/] },
    // In CI, or with `--coverage`. A little below what there was in December 2026: raise them, never lower them.
    coverage: {
      enabled: !!process.env['CI'],
      include: ['src/**/*.{ts,tsx}'],
      reporter: ['text-summary'],
      thresholds: { lines: 86, statements: 85, branches: 83, functions: 77 },
    },
  },
})
