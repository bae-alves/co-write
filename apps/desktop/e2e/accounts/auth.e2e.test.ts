/** Accounts, sessions and keys: `classes.json` says which cases there are, `README.md` why. */
import { generateKeyPairSync } from 'node:crypto'
import { describe, expect } from 'vitest'
import {
  api,
  call,
  connect,
  document,
  newKey,
  person,
  PROJECT,
  prove,
  route,
  SERVER,
  signed,
  sql,
  unique,
  wrongBodies,
  type Key,
  type Person,
  type Proof,
} from '../client'

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({
  format: 'pem',
  type: 'spki',
}) as string
const error = (status: number, message: RegExp) => ({
  status,
  body: { error: expect.stringMatching(message) as string },
})
const NOT_NOW = error(401, /challenge expired or was not for this server/)
const WRONG_KEY = error(401, /No account with that username uses this key/)
const expire = (nonce: string) =>
  sql(
    `UPDATE login_challenges SET expires_at = now() - interval '1 second' WHERE nonce = '${nonce}'`,
  )
const userId = ({ name }: Person) => `(SELECT id FROM users WHERE username = '${name}')`

async function attempt(
  path: 'register' | 'login',
  username: string,
  key: Key,
  proof: Partial<Proof> = {},
) {
  return call('POST', `/api/auth/${path}`, { body: { username, ...(await prove(key, proof)) } })
}
const register = (username: string, key = newKey(), proof: Partial<Proof> = {}) =>
  attempt('register', username, key, proof)
const login = (username: string, key: Key, proof: Partial<Proof> = {}) =>
  attempt('login', username, key, proof)
const me = (token: string) => call('GET', '/api/auth/me', { token })

describe.skipIf(!PROJECT)('POST /api/auth/register', () => {
  const given = route('POST /api/auth/register')
  const accepts = async (username: string, stored = username) => {
    const answer = await register(username)
    expect(answer).toMatchObject({ status: 200, body: { username: stored } })
    expect((await me((answer.body as { token: string }).token)).body).toEqual({ username: stored })
  }
  const short = () => Math.random().toString(36).slice(2, 4).padEnd(2, '0')
  given('username', '2 characters', () => accepts(short()))
  given('username', '32 characters', () => accepts(unique('u'.repeat(23)).padEnd(32, '0')))
  given('username', 'every kind of character', () => accepts(`${unique('a.b_c')}-9`))
  given('username', 'in capitals, with spaces around it', async () => {
    const name = unique()
    await accepts(`  ${name.toUpperCase()} `, name)
  })
  const refuses = async (username: string) =>
    expect(await register(username)).toMatchObject(error(400, /Usernames are 2–32 characters/))
  given('username', 'empty', () => refuses(''))
  given('username', '1 character', () => refuses('a'))
  given('username', '33 characters', () => refuses('a'.repeat(33)))
  given('username', 'another character', async () => {
    for (const name of ['ana bo', 'ána', 'ana/bo', '漢字']) await refuses(name)
  })
  given('username', 'taken', async () => {
    const { name } = await person()
    expect(await register(name)).toMatchObject(error(409, /username is taken/))
  })
  given('username', 'taken, in capitals', async () => {
    const { name } = await person()
    expect(await register(name.toUpperCase())).toMatchObject(error(409, /username is taken/))
  })

  given('key', 'Ed25519', () => accepts(unique()))
  const refusesKey = async (publicKey: string) =>
    expect(await register(unique(), newKey(), { publicKey })).toMatchObject(
      error(400, /Keys are Ed25519/),
    )
  given('key', 'of another kind', () => refusesKey(rsa))
  given('key', 'not PEM', () => refusesKey('ssh-ed25519 AAAA'))
  given('key', 'over 1024 characters', () =>
    refusesKey(newKey().pem.replace('\n', '\n'.repeat(1024))),
  )
  given('key', 'taken', async () => {
    const { key } = await person()
    expect(await register(unique(), key)).toMatchObject(error(409, /key already belongs/))
  })

  given('nonce', 'fresh', () => accepts(unique()))
  given('nonce', 'used', async () => {
    const key = newKey()
    const proof = await prove(key)
    const send = () =>
      call('POST', '/api/auth/register', { body: { username: unique(), ...proof } })
    expect((await send()).status).toBe(200)
    expect(await send()).toMatchObject(NOT_NOW)
  })
  const refusesNonce = async (nonce: string) =>
    expect(await register(unique(), newKey(), { nonce })).toMatchObject(NOT_NOW)
  given('nonce', 'unknown', () => refusesNonce('never-issued'))
  given('nonce', 'empty', () => refusesNonce(''))
  given('nonce', 'over 128 characters', () => refusesNonce('n'.repeat(129)))
  given('nonce', 'expired', async () => {
    const proof = await prove(newKey())
    await expire(proof.nonce)
    expect(
      await call('POST', '/api/auth/register', { body: { username: unique(), ...proof } }),
    ).toMatchObject(NOT_NOW)
  })

  given('origin', 'PUBLIC_URL', () => accepts(unique()))
  given('origin', 'another server', async () => {
    expect(await register(unique(), newKey(), { origin: 'https://evil.example' })).toMatchObject(
      NOT_NOW,
    )
  })

  given('signature', 'by the key', () => accepts(unique()))
  given('signature', 'by another key', async () => {
    const { pem: publicKey } = newKey()
    expect(await register(unique(), newKey(), { publicKey })).toMatchObject(WRONG_KEY)
  })
  given('signature', 'of another text', async () => {
    const key = newKey()
    const signature = signed(key, new URL(SERVER).origin, 'another nonce')
    expect(await register(unique(), key, { signature })).toMatchObject(WRONG_KEY)
  })
  given('signature', 'not base64', async () => {
    expect(await register(unique(), newKey(), { signature: '!?' })).toMatchObject(WRONG_KEY)
  })
  const good = { username: 'x', publicKey: 'x', nonce: 'x', origin: 'x', signature: 'x' }
  wrongBodies(
    given,
    'POST',
    () => '/api/auth/register',
    good,
    async () => undefined,
  )
})

describe.skipIf(!PROJECT)('POST /api/auth/login', () => {
  const given = route('POST /api/auth/login')
  const signsIn = async (who: Person, username = who.name, key = who.key) => {
    const answer = await login(username, key)
    expect(answer).toMatchObject({ status: 200, body: { username: who.name } })
    expect((await me((answer.body as { token: string }).token)).status).toBe(200)
  }
  given('username', 'known', async () => signsIn(await person()))
  given('username', 'in capitals', async () => {
    const ana = await person()
    await signsIn(ana, ana.name.toUpperCase())
  })
  given('username', 'unknown', async () => {
    const { key } = await person()
    expect(await login(unique(), key)).toMatchObject(WRONG_KEY)
  })
  given('key', 'the first', async () => signsIn(await person()))
  given('key', 'added later', async () => {
    const ana = await person()
    const laptop = newKey()
    await api('/api/me/keys', { publicKey: laptop.pem }, ana.token)
    await signsIn(ana, ana.name, laptop)
  })
  given('key', 'of another account', async () => {
    const [ana, bo] = [await person(), await person()]
    expect(await login(ana.name, bo.key)).toMatchObject(WRONG_KEY)
  })
  given('key', 'of nobody', async () => {
    expect(await login((await person()).name, newKey())).toMatchObject(WRONG_KEY)
  })
  given('key', 'removed', async () => {
    const ana = await person()
    const [first] = await api<{ id: number }[]>('/api/me/keys', undefined, ana.token, 'GET')
    const { token } = (await addedKey(ana)).session
    await api(`/api/me/keys/${first!.id}`, undefined, token, 'DELETE')
    expect(await login(ana.name, ana.key)).toMatchObject(WRONG_KEY)
  })
  given('nonce', 'used', async () => {
    const ana = await person()
    const body = { username: ana.name, ...(await prove(ana.key)) }
    expect((await call('POST', '/api/auth/login', { body })).status).toBe(200)
    expect(await call('POST', '/api/auth/login', { body })).toMatchObject(NOT_NOW)
  })
  given('nonce', 'unknown', async () => {
    const ana = await person()
    expect(await login(ana.name, ana.key, { nonce: 'never-issued' })).toMatchObject(NOT_NOW)
  })
  given('nonce', 'expired', async () => {
    const ana = await person()
    const proof = await prove(ana.key)
    await expire(proof.nonce)
    const body = { username: ana.name, ...proof }
    expect(await call('POST', '/api/auth/login', { body })).toMatchObject(NOT_NOW)
  })
  given('origin', 'another server', async () => {
    const ana = await person()
    expect(await login(ana.name, ana.key, { origin: 'https://evil.example' })).toMatchObject(
      NOT_NOW,
    )
  })
  given('signature', 'by another key', async () => {
    const ana = await person()
    expect(await login(ana.name, newKey(), { publicKey: ana.key.pem })).toMatchObject(WRONG_KEY)
  })
  const good = { username: 'x', publicKey: 'x', nonce: 'x', origin: 'x', signature: 'x' }
  wrongBodies(
    given,
    'POST',
    () => '/api/auth/login',
    good,
    async () => undefined,
  )
})

/** Another key for `who`, and a session started with it. */
async function addedKey(who: Person) {
  const key = newKey()
  const { id } = await api<{ id: number }>('/api/me/keys', { publicKey: key.pem }, who.token)
  const session = (await login(who.name, key)).body as { token: string }
  return { id, session }
}

describe.skipIf(!PROJECT)('GET /api/auth/me', () => {
  const given = route('GET /api/auth/me')
  const NOBODY = { status: 401, body: { error: 'Sign in first.' } }
  const withHeader = (Authorization: string) =>
    call('GET', '/api/auth/me', { headers: { Authorization } })
  given('session', 'valid', async () => {
    const ana = await person()
    expect(await me(ana.token)).toMatchObject({ status: 200, body: { username: ana.name } })
  })
  given('session', 'in a header in small letters', async () => {
    expect((await withHeader(`bearer ${(await person()).token}`)).status).toBe(200)
  })
  given('session', 'none', async () => {
    expect(await call('GET', '/api/auth/me')).toMatchObject(NOBODY)
  })
  given('session', 'of another scheme', async () => {
    expect(await withHeader(`Basic ${(await person()).token}`)).toMatchObject(NOBODY)
  })
  given('session', 'empty', async () => expect(await withHeader('Bearer  ')).toMatchObject(NOBODY))
  given('session', 'unknown', async () => expect(await me('not-a-token')).toMatchObject(NOBODY))
  given('session', 'over 512 characters', async () => {
    expect(await me('t'.repeat(513))).toMatchObject(NOBODY)
  })
  given('session', 'signed out', async () => {
    const { token } = await person()
    await api('/api/auth/logout', undefined, token)
    expect(await me(token)).toMatchObject(NOBODY)
  })
  given('session', 'expired', async () => {
    const ana = await person()
    await sql(
      `UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = ${userId(ana)}`,
    )
    expect(await me(ana.token)).toMatchObject(NOBODY)
  })
})

describe.skipIf(!PROJECT)('POST /api/auth/logout', () => {
  const given = route('POST /api/auth/logout')
  given('session', 'valid', async () => {
    const ana = await person()
    const other = (await login(ana.name, ana.key)).body as { token: string }
    expect((await call('POST', '/api/auth/logout', { token: ana.token })).status).toBe(204)
    expect((await me(ana.token)).status).toBe(401)
    expect((await me(other.token)).status, 'only this session ends').toBe(200)
  })
  given('session', 'none', async () => {
    expect((await call('POST', '/api/auth/logout')).status).toBe(204)
  })
  given('session', 'unknown', async () => {
    expect((await call('POST', '/api/auth/logout', { token: 'not-a-token' })).status).toBe(204)
  })
})

describe.skipIf(!PROJECT)('DELETE /api/me', () => {
  const given = route('DELETE /api/me')
  const leave = (token?: string) => call('DELETE', '/api/me', { token })
  given('session', 'valid', async () => {
    const ana = await person()
    expect((await leave(ana.token)).status).toBe(204)
    expect((await me(ana.token)).status).toBe(401)
    expect(await login(ana.name, ana.key)).toMatchObject(WRONG_KEY)
  })
  given('session', 'none', async () => expect((await leave()).status).toBe(401))
  given('account', 'with documents', async () => {
    const [ana, bo] = [await person(), await person()]
    const id = await document(ana, [[bo, 'editor']])
    await leave(ana.token)
    expect((await call('GET', '/api/docs', { token: bo.token })).body).toEqual([])
    const ticket = await call('POST', '/api/ws-ticket', {
      token: bo.token,
      body: { documentId: id },
    })
    expect(ticket.status).toBe(404)
  })
  given('account', 'in documents of others', async () => {
    const [ana, bo] = [await person(), await person()]
    const id = await document(ana, [[bo, 'editor']])
    await leave(bo.token)
    const { synced } = connect(id, ana.token)
    await synced
    expect((await call('GET', '/api/docs', { token: ana.token })).body).toMatchObject([{ id }])
  })
  given('account', 'gone: its name and key are free', async () => {
    const ana = await person()
    await leave(ana.token)
    expect((await register(ana.name, ana.key)).status).toBe(200)
  })
})

describe.skipIf(!PROJECT)('GET /api/me/keys', () => {
  const given = route('GET /api/me/keys')
  given('session', 'valid', async () => {
    const ana = await person()
    await addedKey(ana)
    const keys = await api<object[]>('/api/me/keys', undefined, ana.token, 'GET')
    expect(keys).toHaveLength(2)
    expect(keys[0]).toEqual({
      id: expect.any(Number) as number,
      fingerprint: expect.stringMatching(/^SHA256:[A-Za-z0-9+/]{43}$/) as string,
      createdAt: expect.any(Number) as number,
    })
  })
  given('session', 'none', async () => {
    expect((await call('GET', '/api/me/keys')).status).toBe(401)
  })
})

describe.skipIf(!PROJECT)('POST /api/me/keys', () => {
  const given = route('POST /api/me/keys')
  const add = (publicKey: string, token?: string) =>
    call('POST', '/api/me/keys', { token, body: { publicKey } })
  given('session', 'none', async () => expect((await add(newKey().pem)).status).toBe(401))
  given('key', 'new', async () => {
    expect(await add(newKey().pem, (await person()).token)).toMatchObject({
      status: 201,
      body: { fingerprint: expect.stringMatching(/^SHA256:/) as string },
    })
  })
  const refuses = async (pem: string) =>
    expect(await add(pem, (await person()).token)).toMatchObject(
      error(400, /Paste an Ed25519 public key/),
    )
  given('key', 'of another kind', () => refuses(rsa))
  given('key', 'not PEM', () => refuses('ssh-ed25519 AAAA'))
  given('key', 'already here', async () => {
    const ana = await person()
    expect(await add(ana.key.pem, ana.token)).toMatchObject(error(409, /already belongs/))
  })
  given('key', 'of another account', async () => {
    const [ana, bo] = [await person(), await person()]
    expect(await add(bo.key.pem, ana.token)).toMatchObject(error(409, /already belongs/))
  })
  wrongBodies(
    given,
    'POST',
    () => '/api/me/keys',
    { publicKey: 'x' },
    async () => (await person()).token,
  )
})

describe.skipIf(!PROJECT)('DELETE /api/me/keys/{id}', () => {
  const given = route('DELETE /api/me/keys/{id}')
  const remove = (id: number | string, token?: string) =>
    call('DELETE', `/api/me/keys/${id}`, { token })
  const firstKey = async ({ token }: Person) =>
    (await api<{ id: number }[]>('/api/me/keys', undefined, token, 'GET'))[0]!.id
  given('session', 'none', async () => expect((await remove(1)).status).toBe(401))
  given('key', 'one of several', async () => {
    const ana = await person()
    const { id, session } = await addedKey(ana)
    expect((await remove(id, ana.token)).status).toBe(204)
    expect((await me(session.token)).status, 'its sessions end').toBe(401)
    expect((await me(ana.token)).status, 'others go on').toBe(200)
  })
  given('key', 'the last way in', async () => {
    const ana = await person()
    expect(await remove(await firstKey(ana), ana.token)).toMatchObject(
      error(409, /last way to sign in/),
    )
  })
  const MISSING = error(404, /No such key/)
  given('key', 'of another account', async () => {
    const [ana, bo] = [await person(), await person()]
    await addedKey(bo)
    expect(await remove(await firstKey(bo), ana.token)).toMatchObject(MISSING)
    expect(await api('/api/me/keys', undefined, bo.token, 'GET')).toHaveLength(2)
  })
  given('key', 'unknown', async () => {
    expect(await remove(999_999_999, (await person()).token)).toMatchObject(MISSING)
  })
  given('key', 'not a number', async () => {
    expect(await remove('first', (await person()).token)).toMatchObject(MISSING)
  })
})
