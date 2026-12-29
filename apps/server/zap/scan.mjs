/**
 * Attacks a throwaway instance with OWASP ZAP. Red (high) alerts make it fail, and so does a scan
 * that did not get through to the API. Everything else is in `report/`. From the repository:
 *
 *   docker build -t ghcr.io/bae-alves/co-write-server:ci apps/server
 *   node apps/server/zap/scan.mjs [port]
 */
import { generateKeyPairSync, sign } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { docker, withInstance } from '../instance.mjs'

const ZAP = 'ghcr.io/zaproxy/zaproxy:2.17.1-bare'
const project = 'co-write-zap'
const port = process.argv[2] ?? '8080'
/** The server as we reach it. ZAP does it from its place in the network of the containers. */
const local = `http://localhost:${port}`
const here = import.meta.dirname
const report = join(here, 'report')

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
async function user(username, target) {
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

async function scan({ target, folder }) {
  const token = await user('ana', target)
  await user('bo', target)
  const document = async (title) => (await post('/api/docs', { title }, token)).id
  // Signing out, deleting the account and deleting a document would end the scan of the rest, so
  // each has a session or a document of its own.
  const values = {
    TARGET: target,
    TOKEN: token,
    TOKEN_LOGOUT: await user('leaver', target),
    TOKEN_DELETE: await user('goner', target),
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

// Makes the OAuth routes exist. ZAP can't reach GitHub, see `--add-host`.
const settings = { OAUTH_GITHUB_CLIENT_ID: 'zap', OAUTH_GITHUB_CLIENT_SECRET: 'zap' }
process.exitCode = await withInstance({ project, port, settings }, scan)
if (process.exitCode !== 0) console.error('ZAP: red alerts, or requests that failed. See above.')
