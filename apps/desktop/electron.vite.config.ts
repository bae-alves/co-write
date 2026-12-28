import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

// The CSP is a response header set by main (see src/main/csp.ts), so it can follow the server
// chosen at runtime.
export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    resolve: { alias: { '@': resolve('src/renderer/src') } },
    plugins: [react(), tailwindcss()],
    // The CSP allows fonts from the app itself, not inlined as data: URLs.
    build: { assetsInlineLimit: 0 },
  },
})
