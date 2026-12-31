/**
 * A server behind a proxy, with low limits, without PUBLIC_URL, and at last without its database:
 * `classes.json` says which cases there are, `README.md` why.
 */
import { execFileSync } from 'node:child_process'
import { describe, expect } from 'vitest'
import { call, newKey, person, PROJECT, prove, route, SERVER, unique, until } from '../client'

let clients = 0
/** What the proxy adds for a client that has not been here. */
const newClient = () => ({ 'X-Forwarded-For': `10.0.0.${++clients}` })
const challenge = async (headers?: Record<string, string>) =>
  (await call('POST', '/api/auth/challenge', { headers })).status
const RATE_LIMIT = 3
const used = async (headers = newClient()) => {
  for (let i = 0; i < RATE_LIMIT; i++) expect(await challenge(headers)).toBe(200)
  return headers
}

describe.skipIf(!PROJECT)('POST /api/auth/challenge', () => {
  const given = route('POST /api/auth/challenge')
  given('requests', 'within the limit', async () => void (await used()))
  given('requests', 'over the limit', async () => expect(await challenge(await used())).toBe(429))
  given('client', 'another one has its own limit', async () => {
    await used()
    expect(await challenge(newClient())).toBe(200)
  })
  given('client', "the proxy's entry counts, not what the client claims", async () => {
    const { 'X-Forwarded-For': address } = await used()
    expect(await challenge({ 'X-Forwarded-For': `1.2.3.4, ${address}` })).toBe(429)
    expect(await challenge({ 'X-Forwarded-For': `${address}, 10.0.1.1` })).toBe(200)
  })
  given('client', "without a proxy's header", async () => {
    for (let i = 0; i < RATE_LIMIT; i++) expect(await challenge()).toBe(200)
    expect(await challenge()).toBe(429)
  })
})

describe.skipIf(!PROJECT)('POST /api/ws-ticket', () => {
  const given = route('POST /api/ws-ticket')
  /** The answers to one request more than there are tickets: four times as many as sign-ins. */
  const askAll = async () => {
    const headers = newClient()
    const { token } = await person(unique(), headers)
    const statuses: number[] = []
    for (let i = 0; i <= RATE_LIMIT * 4; i++) {
      const body = { documentId: 'nowhere' }
      statuses.push((await call('POST', '/api/ws-ticket', { token, headers, body })).status)
    }
    return statuses
  }
  given('requests', 'within the limit', async () => {
    expect((await askAll()).slice(0, -1)).toEqual(Array(RATE_LIMIT * 4).fill(404))
  })
  given('requests', 'over the limit', async () => expect((await askAll()).at(-1)).toBe(429))
})

describe.skipIf(!PROJECT)('POST /api/auth/register', () => {
  const given = route('POST /api/auth/register')
  const register = async (origin: string) => {
    const headers = newClient()
    const body = { username: unique(), ...(await prove(newKey(), { origin }, headers)) }
    return (await call('POST', '/api/auth/register', { body, headers })).status
  }
  const { host } = new URL(SERVER || 'http://localhost')
  given('origin', 'without PUBLIC_URL, the host', async () => {
    expect(await register(`http://${host}`)).toBe(200)
  })
  given('origin', 'without PUBLIC_URL, the host in capitals', async () => {
    expect(await register(`http://${host.toUpperCase()}`)).toBe(200)
  })
  given('origin', 'without PUBLIC_URL, another host', async () => {
    expect(await register('http://evil.example')).toBe(401)
  })
  given('origin', 'without PUBLIC_URL, not a URL', async () => {
    for (const origin of ['', 'not a url', host]) expect(await register(origin)).toBe(401)
  })
})

describe.skipIf(!PROJECT)('GET /api/instance', () => {
  route('GET /api/instance')('sign-in', 'keys only: no PUBLIC_URL for the provider', async () => {
    expect((await call('GET', '/api/instance')).body).toEqual({ auth: 'accounts', oauth: [] })
  })
})

describe.skipIf(!PROJECT)('GET /health', () => {
  const given = route('GET /health')
  const health = () => call('GET', '/health')
  given('database', 'answers', async () => {
    expect(await health()).toMatchObject({ status: 200, body: { status: 'up' } })
  })
  given('database', 'is gone', async () => {
    const database = `${PROJECT}-postgres-1`
    execFileSync('docker', ['stop', '--time', '1', database], { stdio: 'ignore' })
    try {
      expect(await health()).toMatchObject({ status: 503, body: { status: 'degraded' } })
    } finally {
      execFileSync('docker', ['start', database], { stdio: 'ignore' })
    }
    await until(async () => (await health()).status === 200, 20_000)
  })
})
