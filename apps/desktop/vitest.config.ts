import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@': resolve('src/renderer/src') } },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    // Stylesheets are empty in tests; formulas-style.test.ts reads this one.
    css: { include: [/katex/] },
  },
})
