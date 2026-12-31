/** A server without accounts: `classes.json` says which cases there are, `README.md` why. */
import { describe, expect } from 'vitest'
import { api, call, connect, PROJECT, route, socket, until } from '../client'

const create = () => api<{ id: string; owner?: string }>('/api/docs', { title: 'Everyone’s' })
const ids = async (path = '/api/docs') =>
  (await api<{ id: string }[]>(path, undefined, undefined, 'GET')).map(({ id }) => id)

describe.skipIf(!PROJECT)('GET /api/instance', () => {
  route('GET /api/instance')('sign-in', 'none', async () => {
    expect((await call('GET', '/api/instance')).body).toEqual({ auth: 'none', oauth: [] })
  })
})

describe.skipIf(!PROJECT)('AUTH=none', () => {
  const given = route('AUTH=none')
  const missing = async (requests: [string, string][]) => {
    for (const [method, path] of requests) {
      expect(
        (await call(method, path, { body: method === 'GET' ? undefined : {} })).status,
        path,
      ).toBe(404)
    }
  }
  given('route', 'accounts', () =>
    missing([
      ['POST', '/api/auth/challenge'],
      ['POST', '/api/auth/register'],
      ['POST', '/api/auth/login'],
      ['POST', '/api/auth/logout'],
      ['GET', '/api/auth/me'],
      ['DELETE', '/api/me'],
    ]),
  )
  given('route', 'keys', () =>
    missing([
      ['GET', '/api/me/keys'],
      ['POST', '/api/me/keys'],
      ['DELETE', '/api/me/keys/1'],
    ]),
  )
  given('route', 'providers', () =>
    missing([
      ['GET', '/api/oauth/github/start'],
      ['GET', '/api/oauth/github/callback'],
      ['POST', '/api/oauth/token'],
      ['GET', '/api/me/identities'],
      ['DELETE', '/api/me/identities/1'],
    ]),
  )
  given('route', 'members', async () => {
    const { id } = await create()
    await missing([
      ['PUT', `/api/docs/${id}/members`],
      ['DELETE', `/api/docs/${id}/members/ana`],
    ])
  })

  given('document', 'anyone creates it', async () => {
    expect(await create()).toMatchObject({ title: 'Everyone’s', role: 'editor' })
  })
  given('document', 'everyone sees it', async () => {
    const { id } = await create()
    expect(await ids()).toContain(id)
  })
  given('document', 'anyone deletes and restores it', async () => {
    const { id } = await create()
    expect((await call('DELETE', `/api/docs/${id}`)).status).toBe(204)
    expect(await ids()).not.toContain(id)
    expect(await ids('/api/docs/trash')).toContain(id)
    expect((await call('POST', `/api/docs/${id}/restore`)).status).toBe(204)
    expect(await ids()).toContain(id)
  })
  given('document', 'nobody owns it', async () =>
    expect(await create()).not.toHaveProperty('owner'),
  )

  given('socket', 'without a ticket', async () => {
    const { id } = await create()
    const [one, other] = [socket(id, ''), socket(id, '')]
    await Promise.all([one.opened, other.opened])
    // Both are asked for their state: who comes without a name can write.
    for (const each of [one, other]) each.send(new Uint8Array([0, 0, 1, 0]))
    await until(() => one.starting(0, 0).length === 1 && other.starting(0, 0).length === 1)
  })
  given('socket', 'with a ticket', async () => {
    // The desktop asks for one everywhere.
    const { id } = await create()
    const [roles, editor] = [[] as string[], connect(id, '', undefined, [])]
    const other = connect(id, '', undefined, roles)
    await Promise.all([editor.synced, other.synced])
    expect(roles).toEqual(['editor'])
    editor.text.insert(0, 'hello')
    await until(() => other.text.toString() === 'hello')
  })
  given('socket', 'of an unknown document', async () => {
    expect(await socket('nowhere', '').closed).toBe(4404)
  })
  given('socket', 'of something that is no id', async () => {
    expect(await socket('a.b', '').closed).toBe(4404)
  })
})

// Last, because it uses up the tickets of this minute.
describe.skipIf(!PROJECT)('POST /api/ws-ticket', () => {
  route('POST /api/ws-ticket')(
    'client',
    'what it claims to be does not count without a proxy',
    async () => {
      const { id } = await create()
      const statuses: number[] = []
      for (let i = 0; i < 9; i++) {
        const headers = { 'X-Forwarded-For': `10.0.0.${i}` }
        statuses.push(
          (await call('POST', '/api/ws-ticket', { body: { documentId: id }, headers })).status,
        )
      }
      // Eight a minute, four times RATE_LIMIT.
      expect(statuses.at(-1)).toBe(429)
    },
  )
})
