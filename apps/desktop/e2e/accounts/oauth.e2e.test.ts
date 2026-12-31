/**
 * Sign-in through a provider: `classes.json` says which cases there are, `README.md` why. The
 * tests are the browser and the desktop; the provider is `provider.mjs`.
 */
import { createHash, randomBytes } from 'node:crypto'
import { describe, expect } from 'vitest'
import { api, call, person, PROJECT, route, sql, unique, wrongBodies } from '../client'

const error = (status: number, message: RegExp) => ({
  status,
  body: { error: expect.stringMatching(message) as string },
})
/** What the browser shows. */
const page = (status: number, message: RegExp) => ({
  status,
  body: expect.stringMatching(message) as string,
})
const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')
const CHALLENGE = s256('any')
const CALLBACK = '/api/oauth/oidc/callback'

const start = (query: Record<string, string>, provider = 'oidc') =>
  call('GET', `/api/oauth/${provider}/start?${new URLSearchParams(query).toString()}`)
const callback = (query: Record<string, string>, provider = 'oidc') =>
  call('GET', `/api/oauth/${provider}/callback?${new URLSearchParams(query).toString()}`)
const location = ({ headers }: { headers: Headers }) => new URL(headers.get('Location')!)

/** The browser has been sent to the provider: the state to come back with. */
async function started(challenge = CHALLENGE) {
  const answer = await start({ port: '5000', code_challenge: challenge })
  expect(answer.status).toBe(302)
  return location(answer).searchParams.get('state')!
}

type Claims = Record<string, string>
const claims = (name?: string): Claims => ({
  sub: unique('sub'),
  ...(name && { preferred_username: name }),
})
/** The provider's code for a person, see `provider.mjs`. */
const codeFor = (person: Claims) => Buffer.from(JSON.stringify(person)).toString('base64url')

/** All of it but the last step: what the desktop gets to redeem. */
async function approved(who: Claims) {
  const codeVerifier = randomBytes(32).toString('base64url')
  const state = await started(s256(codeVerifier))
  const code = location(await callback({ state, code: codeFor(who) })).searchParams.get('code')!
  return { code, codeVerifier }
}
const redeem = (body: object, token?: string) => call('POST', '/api/oauth/token', { body, token })
const signIn = async (who: Claims, token?: string) => redeem(await approved(who), token)
async function signedIn(who: Claims) {
  const answer = await signIn(who)
  expect(answer.status).toBe(200)
  return answer.body as { username: string; token: string }
}

describe.skipIf(!PROJECT)('GET /api/oauth/{provider}/start', () => {
  const given = route('GET /api/oauth/{provider}/start')
  const good = { port: '5000', code_challenge: CHALLENGE }
  // In this order: the provider gets better with every question.
  given('provider', 'out of order', async () => {
    expect(await start(good)).toMatchObject(page(400, /cannot be reached: .*500/))
  })
  given('provider', 'answers no JSON', async () => {
    expect(await start(good)).toMatchObject(page(400, /cannot be reached: .*unexpected/))
  })
  given('provider', 'without endpoints', async () => {
    expect(await start(good)).toMatchObject(
      page(400, /cannot be reached: No authorization_endpoint/),
    )
  })
  given('provider', 'OpenID Connect', async () => {
    const url = location(await start(good))
    expect(url.origin + url.pathname).toBe('http://provider:9000/authorize')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toContain('openid')
    expect(new URL(url.searchParams.get('redirect_uri')!).pathname).toBe(CALLBACK)
  })
  given('provider', 'GitHub', async () => {
    const url = location(await start(good, 'github'))
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(url.searchParams.get('client_id')).toBe('e2e')
  })
  given('provider', 'unknown', async () => {
    expect(await start(good, 'gitlab')).toMatchObject(page(404, /no such sign-in/))
  })
  const port = async (port: string | undefined, status: number) =>
    expect((await start({ code_challenge: CHALLENGE, ...(port && { port }) })).status).toBe(status)
  given('port', '1024', () => port('1024', 302))
  given('port', '65535', () => port('65535', 302))
  given('port', '1023', () => port('1023', 400))
  given('port', '65536', () => port('65536', 400))
  given('port', 'none', () => port(undefined, 400))
  given('port', 'not a number', () => port('http', 400))
  const challenge = async (value: string | undefined, status: number) =>
    expect((await start({ port: '5000', ...(value && { code_challenge: value }) })).status).toBe(
      status,
    )
  given('challenge', '43 characters', () => challenge('a'.repeat(43), 302))
  given('challenge', '42 characters', () => challenge('a'.repeat(42), 400))
  given('challenge', 'another character', () => challenge(`${'a'.repeat(42)}+`, 400))
  given('challenge', 'none', () => challenge(undefined, 400))
})

describe.skipIf(!PROJECT)('GET /api/oauth/{provider}/callback', () => {
  const given = route('GET /api/oauth/{provider}/callback')
  const EXPIRED = page(400, /sign-in expired/)
  const accepts = async (query: Record<string, string>, answer: [string, RegExp]) => {
    const response = await callback({ state: await started(), ...query })
    expect(response.status).toBe(302)
    const url = location(response)
    expect(url.origin, 'the port that the desktop listens on').toBe('http://127.0.0.1:5000')
    expect(url.searchParams.get(answer[0])).toMatch(answer[1])
  }
  const code = codeFor(claims('ana'))
  given('provider', 'the one it started with', () => accepts({ code }, ['code', /^.{20,}$/]))
  given('provider', 'another one', async () => {
    expect(await callback({ state: await started(), code }, 'github')).toMatchObject(EXPIRED)
  })
  given('provider', 'unknown', async () => {
    expect(await callback({ state: await started(), code }, 'gitlab')).toMatchObject(
      page(400, /Unknown provider/),
    )
  })
  given('state', 'fresh', () => accepts({ code }, ['code', /^.{20,}$/]))
  given('state', 'none', async () => expect(await callback({ code })).toMatchObject(EXPIRED))
  given('state', 'unknown', async () => {
    expect(await callback({ code, state: 'never-issued' })).toMatchObject(EXPIRED)
  })
  given('state', 'used', async () => {
    const state = await started()
    expect((await callback({ code, state })).status).toBe(302)
    expect(await callback({ code, state })).toMatchObject(EXPIRED)
  })
  given('state', 'expired', async () => {
    const state = await started()
    await sql(
      `UPDATE oauth_attempts SET expires_at = now() - interval '1 second' WHERE state = '${state}'`,
    )
    expect(await callback({ code, state })).toMatchObject(EXPIRED)
  })
  given('state', 'over 128 characters', async () => {
    expect(await callback({ code, state: 's'.repeat(129) })).toMatchObject(EXPIRED)
  })
  given('code', 'accepted', () => accepts({ code }, ['code', /^.{20,}$/]))
  given('code', 'refused', () => accepts({ code: 'refused' }, ['error', /^Not you\.$/]))
  given('code', 'none, with an error', () =>
    accepts({ error: 'login_required' }, ['error', /^login_required$/]),
  )
  given('code', 'none, without an error', () => accepts({}, ['error', /^access_denied$/]))
  given('code', 'of a person without an id', () =>
    accepts({ code: codeFor({ name: 'Ana' }) }, ['error', /no subject/]),
  )
})

describe.skipIf(!PROJECT)('POST /api/oauth/token', () => {
  const given = route('POST /api/oauth/token')
  const EXPIRED = error(400, /sign-in expired/)
  given('code', 'fresh', async () => {
    const { token, username } = await signedIn(claims(unique()))
    expect((await call('GET', '/api/auth/me', { token })).body).toEqual({ username })
  })
  given('code', 'unknown', async () => {
    const { codeVerifier } = await approved(claims())
    expect(await redeem({ code: 'never-issued', codeVerifier })).toMatchObject(EXPIRED)
  })
  given('code', 'used', async () => {
    const body = await approved(claims(unique()))
    expect((await redeem(body)).status).toBe(200)
    expect(await redeem(body)).toMatchObject(EXPIRED)
  })
  given('code', 'expired', async () => {
    const who = claims()
    const body = await approved(who)
    await sql(
      `UPDATE oauth_codes SET expires_at = now() - interval '1 second' WHERE subject = '${who['sub']}'`,
    )
    expect(await redeem(body)).toMatchObject(EXPIRED)
  })
  given('code', 'over 128 characters', async () => {
    const { codeVerifier } = await approved(claims())
    expect(await redeem({ code: 'c'.repeat(129), codeVerifier })).toMatchObject(EXPIRED)
  })
  given('verifier', 'of another challenge', async () => {
    const { code, codeVerifier } = await approved(claims())
    expect(await redeem({ code, codeVerifier: 'v'.repeat(43) })).toMatchObject(EXPIRED)
    expect(await redeem({ code, codeVerifier }), 'there is one try').toMatchObject(EXPIRED)
  })
  given('verifier', 'too short', async () => {
    const { code } = await approved(claims())
    expect(await redeem({ code, codeVerifier: 'v'.repeat(42) })).toMatchObject(EXPIRED)
  })

  given('session', 'none, first time', async () => {
    const name = unique()
    expect(await signIn(claims(name))).toMatchObject({ status: 200, body: { username: name } })
  })
  given('session', 'none, known', async () => {
    const who = claims(unique())
    const { username } = await signedIn(who)
    // The provider's id counts, whatever the person is called by now.
    expect((await signedIn({ ...who, preferred_username: unique() })).username).toBe(username)
  })
  given('session', 'valid', async () => {
    const ana = await person()
    const who = claims(unique())
    expect(await signIn(who, ana.token)).toMatchObject({
      status: 200,
      body: { username: ana.name, token: ana.token },
    })
    expect((await signedIn(who)).username, 'now it signs in to that account').toBe(ana.name)
  })
  given('session', 'unknown', async () => {
    const name = unique()
    expect((await signIn(claims(name), 'not-a-token')).status).toBe(401)
    expect(await sql(`SELECT count(*) FROM users WHERE username = '${name}'`)).toBe('0')
  })
  given('identity', 'already linked here', async () => {
    const who = claims(unique())
    const { token, username } = await signedIn(who)
    expect(await signIn(who, token)).toMatchObject({ status: 200, body: { username } })
    expect(await api('/api/me/identities', undefined, token, 'GET')).toHaveLength(1)
  })
  given('identity', 'linked to another account', async () => {
    const who = claims(unique())
    await signedIn(who)
    expect(await signIn(who, (await person()).token)).toMatchObject(
      error(409, /another co-write account/),
    )
  })

  given('name', 'a username', async () => {
    const name = unique('a.b_c')
    expect((await signedIn(claims(name))).username).toBe(name)
  })
  given('name', 'with other characters', async () => {
    const name = unique()
    expect((await signedIn(claims(`(${name.toUpperCase()}) & Søn!`))).username).toBe(`${name}-s-n`)
  })
  given('name', 'over 26 characters', async () => {
    const name = unique('n'.repeat(30))
    expect((await signedIn(claims(name))).username).toMatch(/^n{26}(-\w+)?$/)
  })
  given('name', 'taken', async () => {
    const { name } = await person()
    expect((await signedIn(claims(name))).username).toBe(`${name}-2`)
  })
  given('name', 'taken ten times', async () => {
    const name = unique()
    const names: string[] = []
    for (let i = 0; i < 10; i++) names.push((await signedIn(claims(name))).username)
    expect(names.slice(0, 9)).toEqual([
      name,
      ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${name}-${n}`),
    ])
    expect(names[9]).toMatch(new RegExp(`^${name}-[a-z0-9_-]{4}$`))
  })
  given('name', 'only an e-mail address', async () => {
    const name = unique()
    const who = { ...claims(), email: `${name}@example.org`, name: 'Ana' }
    expect((await signedIn(who)).username).toBe(name)
  })
  given('name', 'only a display name', async () => {
    const name = unique()
    expect((await signedIn({ ...claims(), name: `${name} Silva` })).username).toBe(`${name}-silva`)
  })
  given('name', 'none', async () => {
    expect((await signedIn(claims())).username).toMatch(/^user(-\w+)?$/)
  })
  const good = { code: 'x', codeVerifier: 'x' }
  wrongBodies(
    given,
    'POST',
    () => '/api/oauth/token',
    good,
    async () => undefined,
  )
})

interface Identity {
  readonly id: number
}
const identities = (token: string) => api<Identity[]>('/api/me/identities', undefined, token, 'GET')

describe.skipIf(!PROJECT)('GET /api/me/identities', () => {
  const given = route('GET /api/me/identities')
  given('session', 'valid', async () => {
    const name = unique()
    const { token } = await signedIn(claims(name))
    expect(await identities(token)).toEqual([
      {
        id: expect.any(Number) as number,
        provider: 'oidc',
        name,
        createdAt: expect.any(Number) as number,
      },
    ])
  })
  given('session', 'none', async () => {
    expect((await call('GET', '/api/me/identities')).status).toBe(401)
  })
})

describe.skipIf(!PROJECT)('DELETE /api/me/identities/{id}', () => {
  const given = route('DELETE /api/me/identities/{id}')
  const unlink = (id: number | string, token?: string) =>
    call('DELETE', `/api/me/identities/${id}`, { token })
  const MISSING = error(404, /No such sign-in/)
  given('session', 'none', async () => expect((await unlink(1)).status).toBe(401))
  given('identity', 'one of several ways in', async () => {
    const ana = await person()
    const who = claims(unique())
    await signIn(who, ana.token)
    const { token } = await signedIn(who)
    const [identity] = await identities(ana.token)
    expect((await unlink(identity!.id, ana.token)).status).toBe(204)
    expect((await call('GET', '/api/auth/me', { token })).status, 'its sessions end').toBe(401)
    expect((await call('GET', '/api/auth/me', { token: ana.token })).status).toBe(200)
  })
  given('identity', 'the last way in', async () => {
    const { token } = await signedIn(claims(unique()))
    const [identity] = await identities(token)
    expect(await unlink(identity!.id, token)).toMatchObject(error(409, /last way to sign in/))
  })
  given('identity', 'of another account', async () => {
    const bo = await signedIn(claims(unique()))
    const [identity] = await identities(bo.token)
    expect(await unlink(identity!.id, (await person()).token)).toMatchObject(MISSING)
    expect(await identities(bo.token)).toHaveLength(1)
  })
  given('identity', 'unknown', async () => {
    expect(await unlink(999_999_999, (await person()).token)).toMatchObject(MISSING)
  })
  given('identity', 'not a number', async () => {
    expect(await unlink('first', (await person()).token)).toMatchObject(MISSING)
  })
})

describe.skipIf(!PROJECT)('GET /api/instance', () => {
  route('GET /api/instance')('sign-in', 'keys and providers', async () => {
    expect((await call('GET', '/api/instance')).body).toEqual({
      auth: 'accounts',
      oauth: [
        { id: 'github', name: 'GitHub' },
        { id: 'oidc', name: 'Fake' },
      ],
    })
  })
})

describe.skipIf(!PROJECT)('CORS', () => {
  const given = route('CORS')
  const ask = async (origin?: string) => {
    const { headers } = await call('GET', '/api/instance', {
      headers: origin ? { Origin: origin } : {},
    })
    return headers.get('Access-Control-Allow-Origin')
  }
  given('origin', 'none', async () => {
    expect(await ask()).toBeNull()
    expect((await call('GET', '/api/instance')).status).toBe(200)
  })
  given('origin', 'the desktop app', async () =>
    expect(await ask('app://co-write')).toBe('app://co-write'),
  )
  given('origin', 'configured', async () => {
    expect(await ask('https://editor.example')).toBe('https://editor.example')
  })
  given('origin', 'another', async () => expect(await ask('https://evil.example')).toBeNull())
  given('origin', 'a file', async () => expect(await ask('null')).toBeNull())
  const preflight = (method: string, header: string) =>
    call('OPTIONS', '/api/docs', {
      headers: {
        Origin: 'app://co-write',
        'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': header,
      },
    })
  given('preflight', 'a method and headers in use', async () => {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
      const { status, headers } = await preflight(method, 'authorization, content-type')
      expect(status).toBe(200)
      expect(headers.get('Access-Control-Allow-Origin')).toBe('app://co-write')
    }
  })
  given('preflight', 'another method', async () => {
    expect((await preflight('PATCH', 'authorization')).status).toBe(403)
  })
  given('preflight', 'another header', async () => {
    expect((await preflight('GET', 'x-evil')).status).toBe(403)
  })
})
