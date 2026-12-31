/**
 * End to end: real Yjs documents synced through y-websocket and the running Ktor server
 * (with PostgreSQL). Not part of `pnpm test`: `run.mjs` gives it an instance of its own, or run it
 * against a live server with
 *
 *   CO_WRITE_E2E_SERVER=http://localhost:8080 pnpm --filter @co-write/desktop test:e2e
 */
import * as Y from 'yjs'
import { describe, expect, it } from 'vitest'
import { api, connect, person, SERVER, until } from './client'

describe.skipIf(!SERVER)('collaboration through the server', () => {
  it('syncs two editors, keeps offline edits, and persists the result', async () => {
    const ana = (await person()).token
    const bo = (await person()).token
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
    const ana = (await person()).token
    const cy = (await person()).token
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
    const ana = (await person()).token
    const cy = (await person()).token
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
    const ana = (await person()).token
    const bo = (await person()).token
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
    const ana = (await person()).token
    const bo = (await person()).token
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
    const ana = (await person()).token
    const { id } = await api<{ id: string }>('/api/docs', { title: 'E2E' }, ana)
    const c = connect(id, 'not-a-token')
    const closed = await new Promise<number>((resolve) =>
      c.provider.on('closed', ({ code }) => resolve(code)),
    )
    expect(closed).toBe(4401)
    expect(c.provider.shouldConnect).toBe(false)
  })
})
