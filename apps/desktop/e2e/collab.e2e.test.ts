/**
 * End to end: real Yjs documents synced through y-websocket and the running Ktor server
 * (with PostgreSQL). Not part of `pnpm test`: `run.mjs` gives it an instance of its own, or run it
 * against a live server with
 *
 *   CO_WRITE_E2E_SERVER=http://localhost:8080 pnpm --filter @co-write/desktop test:e2e
 */
import { generateKeyPairSync, sign } from 'node:crypto'
import { ticketSocket } from '@/features/document/repository'
import { ApiError } from '@/server/repository'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'
import { afterEach, describe, expect, it } from 'vitest'

const SERVER = process.env['CO_WRITE_E2E_SERVER'] ?? ''
const WS = `${SERVER.replace(/^http/, 'ws')}/ws/docs`
const providers: WebsocketProvider[] = []

async function api<T>(path: string, body?: unknown, token?: string, method = 'POST'): Promise<T> {
  const response = await fetch(`${SERVER}${path}`, {
    method: body === undefined && method === 'POST' ? 'POST' : method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`)
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T)
}

const unique = () => Math.random().toString(36).slice(2, 10)

/** Registers a user the way the desktop does: a fresh Ed25519 key signs the server's nonce. */
async function user(): Promise<string> {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const { nonce } = await api<{ nonce: string }>('/api/auth/challenge')
  const origin = new URL(SERVER).origin
  const signature = sign(null, Buffer.from(`co-write-login\n${origin}\n${nonce}`), privateKey)
  const { token } = await api<{ token: string }>('/api/auth/register', {
    username: `e2e-${unique()}`,
    publicKey: publicKey.export({ format: 'pem', type: 'spki' }),
    nonce,
    origin,
    signature: signature.toString('base64'),
  })
  return token
}

/** Every (re)connect trades the session for a fresh single-use ticket, as the desktop does. */
function ticketFor(docId: string, token: string, roles: string[] = []) {
  return ticketSocket(async () => {
    const response = await fetch(`${SERVER}/api/ws-ticket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ documentId: docId }),
    })
    if (!response.ok) throw new ApiError(response.status, await response.text())
    const { ticket, role } = (await response.json()) as { ticket: string; role: string }
    roles.push(role)
    return ticket
  })
}

function connect(docId: string, token: string, doc = new Y.Doc(), roles: string[] = []) {
  const provider = new WebsocketProvider(WS, docId, doc, {
    WebSocketPolyfill: ticketFor(docId, token, roles) as unknown as typeof WebSocket,
    disableBc: true,
  })
  providers.push(provider)
  const synced = new Promise<void>((resolve) => {
    const check = (isSynced: boolean) => isSynced && resolve()
    provider.on('sync', check)
  })
  return { doc, text: doc.getText('content'), provider, synced }
}

const until = async (condition: () => boolean, ms = 5_000) => {
  const start = Date.now()
  while (!condition()) {
    if (Date.now() - start > ms) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

afterEach(() => {
  providers.splice(0).forEach((provider) => provider.destroy())
})

describe.skipIf(!SERVER)('collaboration through the server', () => {
  it('syncs two editors, keeps offline edits, and persists the result', async () => {
    const ana = await user()
    const bo = await user()
    const { id } = await api<{ id: string }>('/api/docs', { title: 'E2E' }, ana)
    const boName = (await api<{ username: string }>('/api/auth/me', undefined, bo, 'GET')).username
    await api(`/api/docs/${id}/members`, { username: boName, role: 'editor' }, ana, 'PUT')

    const a = connect(id, ana)
    const b = connect(id, bo)
    await Promise.all([a.synced, b.synced])

    a.text.insert(0, '# Plan\n')
    await until(() => b.text.toString() === '# Plan\n')
    b.text.insert(b.text.length, '- from bo\n')
    await until(() => a.text.toString() === '# Plan\n- from bo\n')

    // bo goes offline and keeps typing; ana edits meanwhile.
    b.provider.disconnect()
    b.text.insert(0, '> offline\n')
    a.text.insert(a.text.length, '- from ana\n')
    b.provider.connect()
    await until(
      () => a.text.toString() === b.text.toString() && a.text.toString().includes('offline'),
    )
    expect(a.text.toString()).toBe('> offline\n# Plan\n- from bo\n- from ana\n')

    // Many edits trigger compaction; a fresh client still gets exactly the same text.
    for (let i = 0; i < 12; i++) a.text.insert(a.text.length, `${i}`)
    await until(() => b.text.toString() === a.text.toString())
    const fresh = connect(id, bo)
    await fresh.synced
    await until(() => fresh.text.toString() === a.text.toString())
  })

  it('makes viewers read-only on the server', async () => {
    const ana = await user()
    const cy = await user()
    const { id } = await api<{ id: string }>('/api/docs', { title: 'E2E' }, ana)
    const cyName = (await api<{ username: string }>('/api/auth/me', undefined, cy, 'GET')).username
    await api(`/api/docs/${id}/members`, { username: cyName, role: 'viewer' }, ana, 'PUT')

    const a = connect(id, ana)
    const viewer = connect(id, cy)
    await Promise.all([a.synced, viewer.synced])
    a.text.insert(0, 'owner text')
    await until(() => viewer.text.toString() === 'owner text')
    viewer.text.insert(0, 'sneaky ')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(a.text.toString()).toBe('owner text')

    const later = connect(id, ana)
    await later.synced
    await until(() => later.text.toString() === 'owner text')
  })

  it('applies a role change to an open session: the viewer reconnects as an editor', async () => {
    const ana = await user()
    const cy = await user()
    const { id } = await api<{ id: string }>('/api/docs', { title: 'E2E' }, ana)
    const cyName = (await api<{ username: string }>('/api/auth/me', undefined, cy, 'GET')).username
    await api(`/api/docs/${id}/members`, { username: cyName, role: 'viewer' }, ana, 'PUT')

    const a = connect(id, ana)
    const roles: string[] = []
    const c = connect(id, cy, new Y.Doc(), roles)
    await Promise.all([a.synced, c.synced])
    expect(roles).toEqual(['viewer'])

    await api(`/api/docs/${id}/members`, { username: cyName, role: 'editor' }, ana, 'PUT')
    await until(() => roles.length === 2 && c.provider.synced)
    expect(roles).toEqual(['viewer', 'editor'])
    c.text.insert(0, 'now I can write')
    await until(() => a.text.toString() === 'now I can write')
    expect(c.provider.shouldConnect).toBe(true)
  })

  it('closes for good once access is gone', async () => {
    const ana = await user()
    const bo = await user()
    const { id } = await api<{ id: string }>('/api/docs', { title: 'E2E' }, ana)
    const boName = (await api<{ username: string }>('/api/auth/me', undefined, bo, 'GET')).username
    await api(`/api/docs/${id}/members`, { username: boName, role: 'editor' }, ana, 'PUT')
    const b = connect(id, bo)
    await b.synced
    const closed = new Promise<number>((resolve) =>
      b.provider.on('closed', ({ code }) => resolve(code)),
    )
    await api(`/api/docs/${id}/members/${boName}`, undefined, ana, 'DELETE')
    expect(await closed).toBe(4403)
  })

  it('deleting closes every session for good, and restoring brings the content back', async () => {
    const ana = await user()
    const bo = await user()
    const { id } = await api<{ id: string }>('/api/docs', { title: 'E2E' }, ana)
    const boName = (await api<{ username: string }>('/api/auth/me', undefined, bo, 'GET')).username
    await api(`/api/docs/${id}/members`, { username: boName, role: 'editor' }, ana, 'PUT')
    const b = connect(id, bo)
    await b.synced
    b.text.insert(0, 'keep me')
    const a = connect(id, ana)
    await a.synced
    await until(() => a.text.toString() === 'keep me')

    const closed = new Promise<number>((resolve) =>
      b.provider.on('closed', ({ code }) => resolve(code)),
    )
    await api(`/api/docs/${id}`, undefined, ana, 'DELETE')
    expect(await closed).toBe(4404)
    expect(b.provider.shouldConnect).toBe(false)
    const trash = await api<{ id: string }[]>('/api/docs/trash', undefined, ana, 'GET')
    expect(trash.map((doc) => doc.id)).toEqual([id])

    await api(`/api/docs/${id}/restore`, undefined, ana)
    const back = connect(id, bo)
    await back.synced
    await until(() => back.text.toString() === 'keep me')
  })

  it('closes for good on a bad token', async () => {
    const ana = await user()
    const { id } = await api<{ id: string }>('/api/docs', { title: 'E2E' }, ana)
    const c = connect(id, 'not-a-token')
    const closed = await new Promise<number>((resolve) =>
      c.provider.on('closed', ({ code }) => resolve(code)),
    )
    expect(closed).toBe(4401)
    expect(c.provider.shouldConnect).toBe(false)
  })
})
