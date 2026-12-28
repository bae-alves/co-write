/**
 * Attacks a throwaway instance with OWASP ZAP. Red (high) alerts make it fail, and so does a scan
 * that did not get through to the API. Everything else is in `report/`. From the repository:
 *
 *   docker build -t ghcr.io/bae-alves/co-write-server:ci apps/server
 *   node apps/server/zap/scan.mjs [port]
 *
 * The instance is the one people run: `deploy/docker-compose.yml` with `deploy/.env.example`.
 */
import { spawnSync } from 'node:child_process'
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const ZAP = 'ghcr.io/zaproxy/zaproxy:2.17.1-bare'
const project = 'co-write-zap'
const port = process.argv[2] ?? '8080'
/** The server as we reach it, and as ZAP does from its place in the network of the containers. */
const local = `http://localhost:${port}`
const target = `http://server:${port}`
const here = import.meta.dirname
const deploy = join(here, '../../../deploy')
const report = join(here, 'report')

function docker(...args) {
  const { status, error } = spawnSync('docker', args, { stdio: 'inherit' })
  if (error) throw error
  return status
}

/** Its own folder and project name, so it can't meet an instance (or a volume) that is in use. */
const folder = mkdtempSync(join(tmpdir(), 'co-write-zap-'))
const compose = (...args) =>
  docker('compose', '-p', project, '--project-directory', folder, ...args)

function settings() {
  const own = {
    PORT: port,
    PUBLIC_URL: target,
    CO_WRITE_VERSION: 'ci',
    DATABASE_PASSWORD: randomBytes(16).toString('hex'),
    // The limits work, see RateLimitTest; here they would only hide what is behind them.
    RATE_LIMIT: '1000000',
    // Makes the OAuth routes exist. ZAP can't reach GitHub, see `--add-host`.
    OAUTH_GITHUB_CLIENT_ID: 'zap',
    OAUTH_GITHUB_CLIENT_SECRET: 'zap',
  }
  let env = readFileSync(join(deploy, '.env.example'), 'utf8')
  for (const [name, value] of Object.entries(own)) {
    const line = new RegExp(`^${name}=.*$`, 'm')
    if (!line.test(env)) throw new Error(`deploy/.env.example has no ${name}`)
    env = env.replace(line, `${name}=${value}`)
  }
  return env
}

async function healthy() {
  for (let i = 0; i < 90; i++) {
    const response = await fetch(`${local}/health`).catch(() => null)
    if (response?.ok) return
    await sleep(1000)
  }
  throw new Error('The server did not get healthy.')
}

async function post(path, body, token) {
  const response = await fetch(local + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.json()
}

/** Registers a user the way the desktop app does, and returns the session token. */
async function user(username) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const { nonce } = await post('/api/auth/challenge')
  const text = Buffer.from(`co-write-login\n${target}\n${nonce}`)
  const { token } = await post('/api/auth/register', {
    username,
    publicKey: publicKey.export({ format: 'pem', type: 'spki' }),
    nonce,
    origin: target,
    signature: sign(null, text, privateKey).toString('base64'),
  })
  return token
}

async function scan() {
  copyFileSync(join(deploy, 'docker-compose.yml'), join(folder, 'docker-compose.yml'))
  writeFileSync(join(folder, '.env'), settings())
  if (compose('up', '-d') !== 0) throw new Error('The instance did not start.')
  await healthy()

  const token = await user('ana')
  await user('bo')
  const document = async (title) => (await post('/api/docs', { title }, token)).id
  // Signing out, deleting the account and deleting a document would end the scan of the rest, so
  // each has a session or a document of its own.
  const values = {
    TARGET: target,
    TOKEN: token,
    TOKEN_LOGOUT: await user('leaver'),
    TOKEN_DELETE: await user('goner'),
    DOC: await document('Plan'),
    DOC_TRASH: await document('Old plan'),
  }
  const fill = (_, name) => {
    if (!(name in values)) throw new Error(`plan.yaml has an unknown ${name}`)
    return values[name]
  }

  rmSync(report, { recursive: true, force: true })
  mkdirSync(report)
  chmodSync(report, 0o777) // ZAP is another user in its container
  // ZAP knows variables, too, but not in headers.
  const plan = join(folder, 'plan.yaml')
  writeFileSync(plan, readFileSync(join(here, 'plan.yaml'), 'utf8').replace(/\$\{(\w+)\}/g, fill))
  return docker(
    ...['run', '--rm', '--network', `${project}_default`, '--add-host', 'github.com:127.0.0.1'],
    ...['-v', `${report}:/zap/wrk`, '-v', `${plan}:/zap/plan.yaml:ro`],
    ...[ZAP, 'zap.sh', '-cmd', '-silent', '-autorun', '/zap/plan.yaml'],
  )
}

try {
  process.exitCode = await scan()
  if (process.exitCode !== 0) console.error('ZAP: red alerts, or requests that failed. See above.')
} finally {
  if (process.exitCode !== 0) compose('logs', '--tail', '40', 'server')
  compose('down', '--volumes')
  rmSync(folder, { recursive: true, force: true })
}
