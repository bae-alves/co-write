/**
 * Runs the end-to-end tests against throwaway instances, one for each way to set up a server, and
 * checks that they covered every equivalence class in `classes.json` (see `README.md`). From the
 * repository:
 *
 *   docker build -t ghcr.io/bae-alves/co-write-server:ci apps/server
 *   node apps/desktop/e2e/run.mjs [port] [accounts|none|limits]
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withInstance } from '../../server/instance.mjs'

const [port = '8080', only] = process.argv.slice(2)
const here = import.meta.dirname
const server = `http://localhost:${port}`
const project = 'co-write-e2e'

const oidc = {
  OAUTH_OIDC_ISSUER: 'http://provider:9000',
  OAUTH_OIDC_CLIENT_ID: 'e2e',
  OAUTH_OIDC_CLIENT_SECRET: 'e2e',
  OAUTH_OIDC_NAME: 'Fake',
}
const services = {
  provider: {
    image: 'node:22-alpine',
    init: true,
    command: ['node', '/provider.mjs'],
    environment: { HOSTNAME_OF_PROVIDER: 'provider' },
    volumes: [`${here}/provider.mjs:/provider.mjs:ro`],
  },
}
const instances = {
  accounts: {
    tests: ['e2e/collab', 'e2e/accounts/'],
    services,
    settings: {
      PUBLIC_URL: server, // the clients sign for the address they use
      COMPACT_AFTER: '5', // so that a few edits are enough
      CORS_ALLOWED_HOSTS: 'editor.example',
      OAUTH_GITHUB_CLIENT_ID: 'e2e',
      OAUTH_GITHUB_CLIENT_SECRET: 'e2e',
      ...oidc,
    },
  },
  none: { tests: ['e2e/none/'], settings: { AUTH: 'none', RATE_LIMIT: '2' } },
  limits: {
    tests: ['e2e/limits/'],
    settings: { PUBLIC_URL: '', TRUST_PROXY: 'true', RATE_LIMIT: '3', ...oidc },
  },
}
if (only && !(only in instances)) throw new Error(`No such instance: ${only}`)

const folder = mkdtempSync(join(tmpdir(), `${project}-ledger-`))
/** The tests that pass write the classes here that they cover. */
const ledger = join(folder, 'ledger')
writeFileSync(ledger, '')

function vitest(tests) {
  const { status, error } = spawnSync('pnpm', ['test:e2e', ...tests], {
    cwd: join(here, '..'),
    env: {
      ...process.env,
      CO_WRITE_E2E_SERVER: server,
      CO_WRITE_E2E_PROJECT: project,
      CO_WRITE_E2E_LEDGER: ledger,
    },
    stdio: 'inherit',
  })
  if (error) throw error
  return status ?? 1 // null: a signal ended it
}

/** What is missing: classes without a test that passed, and routes without classes. */
function gaps() {
  const catalog = JSON.parse(readFileSync(join(here, 'classes.json'), 'utf8'))
  const classes = Object.entries(catalog).flatMap(([route, inputs]) =>
    Object.entries(inputs).flatMap(([input, names]) =>
      names.map((name) => `${route} | ${input} | ${name}`),
    ),
  )
  const covered = new Set(readFileSync(ledger, 'utf8').split('\n'))
  const left = classes.filter((name) => !covered.has(name))
  console.log(`Equivalence classes: ${classes.length - left.length} of ${classes.length} covered.`)

  // ZapPlanTest makes sure that ZAP's plan has every route of the server.
  const plan = readFileSync(join(here, '../../server/zap/plan.yaml'), 'utf8')
  const routes = Object.keys(catalog).map(
    (route) => new RegExp(`^${route.replace(/\{\w+\}/g, '[^/]+')}$`),
  )
  const unknown = [...plan.matchAll(/- url: '\$\{TARGET\}([^'?]*)[^\n]*\n(?:\s+method: (\w+))?/g)]
    .map(([, path, method = 'GET']) => `${method} ${path}`)
    .filter((route) => !routes.some((known) => known.test(route)))
  return [...left, ...unknown.map((route) => `${route} has no classes in classes.json`)]
}

try {
  let failed = 0
  for (const [name, { tests, ...options }] of Object.entries(instances)) {
    if (only && name !== only) continue
    failed += await withInstance({ project, port, ...options }, () => vitest(tests))
  }
  const missing = only ? [] : gaps()
  if (missing.length > 0) console.error(`Not covered:\n  ${missing.join('\n  ')}`)
  process.exitCode = failed || missing.length > 0 ? 1 : 0
} finally {
  rmSync(folder, { recursive: true, force: true })
}
