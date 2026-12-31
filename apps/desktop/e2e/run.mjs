/**
 * Runs the end-to-end tests against a throwaway instance. From the repository:
 *
 *   docker build -t ghcr.io/bae-alves/co-write-server:ci apps/server
 *   node apps/desktop/e2e/run.mjs [port]
 */
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { withInstance } from '../../server/instance.mjs'

const port = process.argv[2] ?? '8080'
const server = `http://localhost:${port}`

function tests() {
  const { status, error } = spawnSync('pnpm', ['test:e2e'], {
    cwd: join(import.meta.dirname, '..'),
    env: { ...process.env, CO_WRITE_E2E_SERVER: server },
    stdio: 'inherit',
  })
  if (error) throw error
  return status ?? 1 // null: a signal ended it
}

// The clients sign for the address they use. A few edits are enough to compact a document.
const settings = { PUBLIC_URL: server, COMPACT_AFTER: '5' }
process.exitCode = await withInstance({ project: 'co-write-e2e', port, settings }, tests)
