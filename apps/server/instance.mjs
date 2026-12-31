/**
 * A throwaway instance for the tests that need the whole server: end to end (`apps/desktop/e2e/`),
 * ZAP (`zap/`) and k6 (`k6/`). It is the one people run: `deploy/docker-compose.yml` with `deploy/.env.example`, and the image
 *
 *   docker build -t ghcr.io/bae-alves/co-write-server:ci apps/server
 */
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const deploy = join(import.meta.dirname, '../../deploy')

export function docker(...args) {
  const { status, error } = spawnSync('docker', args, { stdio: 'inherit' })
  if (error) throw error
  return status
}

function environment(settings, javaOptions) {
  let env = readFileSync(join(deploy, '.env.example'), 'utf8')
  for (const [name, value] of Object.entries(settings)) {
    const line = new RegExp(`^${name}=.*$`, 'm')
    if (!line.test(env)) throw new Error(`deploy/.env.example has no ${name}`)
    env = env.replace(line, `${name}=${value}`)
  }
  return `${env}\nJAVA_TOOL_OPTIONS=${javaOptions}\n`
}

async function healthy(port) {
  for (let i = 0; i < 90; i++) {
    const response = await fetch(`http://localhost:${port}/health`).catch(() => null)
    if (response?.ok) return
    await sleep(1000)
  }
  throw new Error('The server did not get healthy.')
}

/**
 * Starts an instance, with other `services` next to it, runs `use`, and removes the instance with its
 * data. Returns what `use` does: an exit status. Containers in the network `<project>_default` reach the server at `target`.
 */
export async function withInstance(
  { project, port, settings = {}, services = {}, javaOptions = '' },
  use,
) {
  // Ctrl+C reaches the container that is running, too. Without a handler, it would end us before
  // the instance is gone.
  process.on('SIGINT', () => {})
  const target = `http://server:${port}`
  /** Its own folder and project name, so it can't meet an instance (or a volume) that is in use. */
  const folder = mkdtempSync(join(tmpdir(), `${project}-`))
  const files = ['compose', '-p', project, '--project-directory', folder]
  const compose = (...args) => docker(...files, ...args)
  const serverLog = () =>
    spawnSync('docker', [...files, 'logs', '--no-log-prefix', 'server'], {
      encoding: 'utf8',
      maxBuffer: Infinity,
    }).stdout
  let status
  try {
    copyFileSync(join(deploy, 'docker-compose.yml'), join(folder, 'docker-compose.yml'))
    // Compose reads it next to the other one, and YAML includes JSON.
    writeFileSync(join(folder, 'docker-compose.override.yml'), JSON.stringify({ services }))
    const own = {
      PORT: port,
      PUBLIC_URL: target,
      CO_WRITE_VERSION: 'ci',
      DATABASE_PASSWORD: randomBytes(16).toString('hex'),
      // The limits work, see RateLimitTest; here they would only hide what is behind them.
      RATE_LIMIT: '1000000',
    }
    writeFileSync(join(folder, '.env'), environment({ ...own, ...settings }, javaOptions))
    if (compose('up', '-d') !== 0) throw new Error('The instance did not start.')
    await healthy(port)
    status = await use({ target, folder, serverLog })
    return status
  } finally {
    if (status !== 0) compose('logs', '--tail', '40', 'server')
    compose('down', '--volumes')
    rmSync(folder, { recursive: true, force: true })
  }
}
