import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@': resolve('src/renderer/src') } },
  test: { include: ['e2e/**/*.e2e.test.ts'], testTimeout: 30_000 },
})
