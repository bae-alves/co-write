/** Tickets and the sockets of documents: `classes.json` says which cases there are, `README.md` why. */
import { randomBytes } from 'node:crypto'
import { request } from 'node:http'
import type { Duplex } from 'node:stream'
import * as Y from 'yjs'
import { describe, expect } from 'vitest'
import {
  call,
  connect,
  document,
  edit,
  join,
  pause,
  person,
  presence,
  PROJECT,
  route,
  SERVER,
  socket,
  sql,
  sync,
  SYNC,
  textOf,
  ticket,
  until,
  wrongBodies,
} from '../client'

const EMPTY = new Uint8Array([0, 0])
const error = (status: number, message: RegExp) => ({
  status,
  body: { error: expect.stringMatching(message) as string },
})
const askTicket = (documentId: string, token?: string) =>
  call('POST', '/api/ws-ticket', { token, body: { documentId } })
const typed = (text: string, doc = new Y.Doc()) => edit(doc, (to) => to.insert(0, text))
const stored = async (id: string) =>
  Number(await sql(`SELECT count(*) FROM document_updates WHERE document_id = '${id}'`))

/** A connection by hand, for what a WebSocket can't do. */
const byHand = async (id: string, token: string): Promise<Duplex> => {
  const value = await ticket(id, token)
  return new Promise((resolve) =>
    request(`${SERVER}/ws/docs/${id}?ticket=${value}`, {
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
        'Sec-WebSocket-Version': '13',
      },
    })
      .on('upgrade', (_, stream) => resolve(stream.pause()))
      .end(),
  )
}
/** Reads on until the server closes the connection with this code. */
const closedWith = (stream: Duplex, code: number) =>
  new Promise<void>((resolve) => {
    let last = Buffer.alloc(0)
    stream.on('data', (data: Buffer) => {
      last = Buffer.concat([last, data]).subarray(-64)
      if (last.includes(Buffer.from([code >> 8, code & 255]))) resolve()
    })
    stream.resume()
  })

/** A document with someone in every role, and someone in none. */
async function cast() {
  const [owner, editor, viewer, stranger] = [
    await person(),
    await person(),
    await person(),
    await person(),
  ]
  const id = await document(owner, [
    [editor, 'editor'],
    [viewer, 'viewer'],
  ])
  return { id, owner, editor, viewer, stranger }
}
type Cast = Awaited<ReturnType<typeof cast>>

describe.skipIf(!PROJECT)('POST /api/ws-ticket', () => {
  const given = route('POST /api/ws-ticket')
  given('session', 'none', async () =>
    expect((await askTicket((await cast()).id)).status).toBe(401),
  )
  const role = async (who: 'owner' | 'editor' | 'viewer') => {
    const people = await cast()
    expect(await askTicket(people.id, people[who].token)).toMatchObject({
      status: 200,
      body: { role: who, ticket: expect.stringMatching(/^.{20,}$/) as string },
    })
  }
  given('caller', 'owner', () => role('owner'))
  given('caller', 'editor', () => role('editor'))
  given('caller', 'viewer', () => role('viewer'))
  given('caller', 'stranger', async () => {
    const { id, stranger } = await cast()
    expect(await askTicket(id, stranger.token)).toMatchObject(error(403, /No access/))
  })
  const MISSING = error(404, /No such document/)
  given('document', 'unknown', async () => {
    expect(await askTicket('nowhere', (await person()).token)).toMatchObject(MISSING)
  })
  given('document', 'not an id', async () => {
    const { token } = await person()
    for (const id of ['', 'a/b', 'a'.repeat(65)])
      expect(await askTicket(id, token)).toMatchObject(MISSING)
  })
  given('document', 'in the trash', async () => {
    const { id, owner } = await cast()
    await call('DELETE', `/api/docs/${id}`, { token: owner.token })
    expect(await askTicket(id, owner.token)).toMatchObject(MISSING)
  })
  const token = async () => (await person()).token
  wrongBodies(given, 'POST', () => '/api/ws-ticket', { documentId: 'x' }, token)
})

describe.skipIf(!PROJECT)('WS /ws/docs/{id}', () => {
  const given = route('WS /ws/docs/{id}')

  given('ticket', 'valid', async () => {
    const { id, owner } = await cast()
    const ana = socket(id, `?ticket=${await ticket(id, owner.token)}`)
    await ana.opened
    ana.send(sync(SYNC.step1, new Uint8Array([0])))
    await until(() => ana.frames.length > 0)
  })
  const refuses = async (id: string, query: string, code = 4401) =>
    expect(await socket(id, query).closed).toBe(code)
  given('ticket', 'none', async () => refuses((await cast()).id, ''))
  given('ticket', 'unknown', async () => refuses((await cast()).id, '?ticket=never-issued'))
  given('ticket', 'used', async () => {
    const { id, owner } = await cast()
    const query = `?ticket=${await ticket(id, owner.token)}`
    await socket(id, query).opened
    await refuses(id, query)
  })
  given('ticket', 'expired', async () => {
    const { id, owner } = await cast()
    const query = `?ticket=${await ticket(id, owner.token)}`
    await sql(
      `UPDATE ws_tickets SET expires_at = now() - interval '1 second' WHERE document_id = '${id}'`,
    )
    await refuses(id, query)
  })
  given('ticket', 'for another document', async () => {
    const { id, owner } = await cast()
    await refuses(await document(owner), `?ticket=${await ticket(id, owner.token)}`)
  })
  given('ticket', 'over 128 characters', async () =>
    refuses((await cast()).id, `?ticket=${'t'.repeat(129)}`),
  )

  given('document', 'new', async () => {
    const { id, owner } = await cast()
    expect(await textOf(id, owner)).toBe('')
  })
  given('document', 'with edits', async () => {
    const { id, owner, editor } = await cast()
    const ana = await join(id, owner)
    ana.send(sync(SYNC.update, typed('# Plan')))
    await until(async () => (await stored(id)) === 1)
    expect(await textOf(id, editor)).toBe('# Plan')
  })
  given('document', 'in the trash since the ticket', async () => {
    const { id, owner } = await cast()
    const query = `?ticket=${await ticket(id, owner.token)}`
    await call('DELETE', `/api/docs/${id}`, { token: owner.token })
    await refuses(id, query, 4404)
  })
  given('document', 'of others since the ticket', async () => {
    const { id, owner, editor } = await cast()
    const query = `?ticket=${await ticket(id, editor.token)}`
    await call('DELETE', `/api/docs/${id}/members/${editor.name}`, { token: owner.token })
    await refuses(id, query, 4403)
  })

  const writes = async (who: 'owner' | 'editor') => {
    const people = await cast()
    const other = connect(people.id, people.viewer.token)
    const one = connect(people.id, people[who].token)
    await Promise.all([other.synced, one.synced])
    one.text.insert(0, 'mine')
    await until(() => other.text.toString() === 'mine')
  }
  given('role', 'owner', () => writes('owner'))
  given('role', 'editor', () => writes('editor'))
  const reads = async (kind: number) => {
    const { id, owner, viewer } = await cast()
    const ana = await join(id, owner)
    const cy = await join(id, viewer)
    cy.send(sync(kind, typed('sneaky')))
    ana.send(sync(SYNC.update, typed('mine')))
    await until(() => cy.starting(0, SYNC.update).length === 1)
    expect(ana.starting(0, SYNC.update)).toEqual([])
    expect(await textOf(id, owner)).toBe('mine')
  }
  given('role', 'viewer: updates', () => reads(SYNC.update))
  given('role', 'viewer: full state', () => reads(SYNC.step2))

  given('frame', 'sync step 1', async () => {
    const { id, owner, editor } = await cast()
    const update = typed('here already')
    ;(await join(id, owner)).send(sync(SYNC.update, update))
    await until(async () => (await stored(id)) === 1)
    const bo = socket(id, `?ticket=${await ticket(id, editor.token)}`)
    await bo.opened
    bo.send(sync(SYNC.step1, new Uint8Array([0])))
    await until(() => bo.frames.length === 3)
    // The log, that this was all, and what the server asks back.
    expect(bo.frames).toEqual([
      sync(SYNC.update, update),
      sync(SYNC.step2, EMPTY),
      sync(SYNC.step1, new Uint8Array([0])),
    ])
  })
  const relays = async (kind: number) => {
    const { id, owner, editor } = await cast()
    const [ana, bo] = [await join(id, owner), await join(id, editor)]
    const update = typed('hello')
    ana.send(sync(kind, update))
    await until(() => bo.frames.length === 1)
    expect(bo.frames).toEqual([sync(SYNC.update, update)])
    expect(ana.frames, 'not back to who sent it').toEqual([])
    expect(await textOf(id, owner)).toBe('hello')
  }
  given('frame', 'sync step 2', () => relays(SYNC.step2))
  given('frame', 'update', () => relays(SYNC.update))
  given('frame', 'presence', async () => {
    const { id, owner, viewer } = await cast()
    const [ana, cy] = [await join(id, owner), await join(id, viewer)]
    const frame = presence(7, 1, { user: { name: 'cy' } })
    cy.send(frame)
    await until(() => ana.frames.length === 1 && cy.frames.length === 1)
    expect(ana.frames).toEqual([frame])
    expect(cy.frames, 'and back, as a sign of life').toEqual([frame])
    expect(await stored(id)).toBe(0)
  })
  given('frame', 'question for presence', async () => {
    const { id, owner } = await cast()
    const ana = await join(id, owner)
    const frame = presence(7, 1, { user: { name: 'ana' } })
    ana.send(frame)
    ana.send(new Uint8Array([3]))
    await until(() => ana.frames.length === 2)
    expect(ana.frames).toEqual([frame, frame])
  })
  /** The server takes no notice of `frame`, and the connection goes on. */
  const ignores = async (frame: Uint8Array | string) => {
    const { id, owner, editor } = await cast()
    const [ana, bo] = [await join(id, owner), await join(id, editor)]
    ana.send(frame)
    ana.send(sync(SYNC.update, typed('still here')))
    await until(() => bo.frames.length > 0)
    expect(bo.frames).toHaveLength(1)
    expect(await stored(id)).toBe(1)
    expect(await textOf(id, owner)).toBe('still here')
  }
  given('frame', 'of an unknown kind', async () => {
    await ignores(new Uint8Array([9, 1, 2]))
    await ignores(new Uint8Array([0, 9, 0]))
  })
  given('frame', 'cut off', () => ignores(sync(SYNC.update, typed('cut off')).slice(0, -3)))
  given('frame', 'empty', () => ignores(new Uint8Array()))
  given('frame', 'text', () => ignores('hello'))
  given('frame', 'over 32 MiB', async () => {
    const { id, owner } = await cast()
    const ana = await byHand(id, owner.token)
    // Only its start, which says how long it is. With all of it on the way, the server cuts the
    // connection, and what it says about that can get lost.
    const start = Buffer.from([0x82, 0xff, ...new Uint8Array(12)])
    start.writeBigUInt64BE(32n * 1024n * 1024n + 1n, 2)
    ana.write(start)
    await closedWith(ana, 1009)
    ana.destroy()
    expect(await stored(id)).toBe(0)
  })

  given('edits', 'of two people at once', async () => {
    const { id, owner, editor } = await cast()
    const [a, b] = [connect(id, owner.token), connect(id, editor.token)]
    await Promise.all([a.synced, b.synced])
    a.text.insert(0, 'ana ')
    b.text.insert(0, 'bo ')
    await until(() => a.text.length === 7 && b.text.length === 7)
    expect(a.text.toString()).toBe(b.text.toString())
    expect(['ana bo ', 'bo ana ']).toContain(a.text.toString())
  })
  given('edits', 'made offline', async () => {
    const { id, owner, editor } = await cast()
    const [a, b] = [connect(id, owner.token), connect(id, editor.token)]
    await Promise.all([a.synced, b.synced])
    b.provider.disconnect()
    b.text.insert(0, 'offline')
    await pause(100)
    expect(a.text.toString()).toBe('')
    b.provider.connect()
    await until(() => a.text.toString() === 'offline')
  })
  given('edits', 'in another document', async () => {
    const { id, owner } = await cast()
    const [here, there] = [await join(id, owner), await join(await document(owner), owner)]
    there.send(sync(SYNC.update, typed('elsewhere')))
    here.send(presence(7, 1, {}))
    await until(() => here.frames.length > 0)
    expect(here.starting(0)).toEqual([])
    expect(await textOf(id, owner)).toBe('')
  })

  given('log', 'shorter than the limit', async () => {
    const { id, owner } = await cast()
    const ana = await join(id, owner)
    const doc = new Y.Doc()
    for (let i = 0; i < 4; i++) ana.send(sync(SYNC.update, typed('x', doc)))
    await until(async () => (await stored(id)) === 4)
    expect(ana.starting(0, SYNC.step1)).toEqual([])
  })
  /**
   * Five edits, the last of which deletes, and the server asks for a snapshot. `answer` makes it of
   * the state after them, or `before` the deletion.
   */
  const atTheLimit = async (answer: (after: Uint8Array, before: Uint8Array) => Uint8Array) => {
    const { id, owner } = await cast()
    const ana = await join(id, owner)
    const doc = new Y.Doc()
    for (const word of ['four', 'three ', 'two ', 'one '])
      ana.send(sync(SYNC.update, typed(word, doc)))
    const before = Y.encodeStateAsUpdate(doc)
    ana.send(
      sync(
        SYNC.update,
        edit(doc, (text) => text.delete(0, 4)),
      ),
    )
    await until(() => ana.starting(0, SYNC.step1).length === 1)
    ana.send(sync(SYNC.step2, answer(Y.encodeStateAsUpdate(doc), before)))
    return { id, owner }
  }
  given('log', 'at the limit', async () => {
    const { id, owner } = await atTheLimit((after) => after)
    await until(async () => (await stored(id)) === 1)
    expect(await textOf(id, owner)).toBe('two three four')
  })
  given('log', 'a snapshot that lacks an edit', async () => {
    const { id, owner } = await atTheLimit(() => typed('mine '))
    await until(async () => (await stored(id)) === 6)
    expect(['mine two three four', 'two three fourmine ']).toContain(await textOf(id, owner))
  })
  given('log', 'a snapshot that lacks a deletion', async () => {
    const { id, owner } = await atTheLimit((_, before) => before)
    await until(async () => (await stored(id)) === 6)
    expect(await textOf(id, owner)).toBe('two three four')
  })
  given('log', 'after everyone left', async () => {
    const { id, owner, editor } = await cast()
    const a = connect(id, owner.token)
    await a.synced
    a.text.insert(0, 'keep me')
    await until(async () => (await stored(id)) > 0)
    a.provider.destroy()
    await pause(200)
    expect(await textOf(id, editor)).toBe('keep me')
  })

  given('presence', 'there before', async () => {
    const { id, owner, editor } = await cast()
    const [frame, ana] = [presence(7, 1, { user: { name: 'ana' } }), await join(id, owner)]
    ana.send(frame)
    await until(() => ana.frames.length === 1)
    const bo = await join(id, editor)
    await until(() => bo.frames.length === 1)
    expect(bo.frames).toEqual([frame])
  })
  given('presence', 'leaves', async () => {
    const { id, owner, editor } = await cast()
    const [ana, bo] = [await join(id, owner), await join(id, editor)]
    ana.send(presence(7, 1, { user: { name: 'ana' } }))
    await until(() => bo.frames.length === 1)
    ana.ws.close()
    await until(() => bo.frames.length === 2)
    expect(bo.frames[1]).toEqual(presence(7, 2, null))
  })

  /** What `change` does to the connections of the owner, the editor and the viewer. */
  const after = async (change: (people: Cast) => Promise<{ status: number }>) => {
    const people = await cast()
    const sockets = [await join(people.id, people.owner), await join(people.id, people.editor)]
    sockets.push(await join(people.id, people.viewer))
    expect((await change(people)).status).toBe(204)
    return Promise.all(
      sockets.map(({ closed }) => Promise.race([closed, pause(300).then(() => 'open')])),
    )
  }
  const setRole = (people: Cast, who: 'editor' | 'viewer', role: string) =>
    call('PUT', `/api/docs/${people.id}/members`, {
      token: people.owner.token,
      body: { username: people[who].name, role },
    })
  given('access', 'another role', async () => {
    expect(await after((people) => setRole(people, 'viewer', 'editor'))).toEqual([
      'open',
      'open',
      4000,
    ])
  })
  given('access', 'the same role', async () => {
    expect(await after((people) => setRole(people, 'viewer', 'viewer'))).toEqual([
      'open',
      'open',
      'open',
    ])
  })
  given('access', 'taken away', async () => {
    const codes = await after(({ id, owner, editor }) =>
      call('DELETE', `/api/docs/${id}/members/${editor.name}`, { token: owner.token }),
    )
    expect(codes).toEqual(['open', 4403, 'open'])
  })
  given('access', 'handed over', async () => {
    expect(await after((people) => setRole(people, 'editor', 'owner'))).toEqual([
      4000,
      4000,
      'open',
    ])
  })
  given('access', 'the document is deleted', async () => {
    const codes = await after(({ id, owner }) =>
      call('DELETE', `/api/docs/${id}`, { token: owner.token }),
    )
    expect(codes).toEqual([4404, 4404, 4404])
  })
  given('access', 'the account is deleted', async () => {
    const codes = await after(({ editor }) => call('DELETE', '/api/me', { token: editor.token }))
    expect(codes).toEqual(['open', 4401, 'open'])
  })
  given('access', "the owner's account is deleted", async () => {
    const codes = await after(({ owner }) => call('DELETE', '/api/me', { token: owner.token }))
    expect(codes).toEqual([4404, 4404, 4404])
  })

  given('client', 'reads too slowly', async () => {
    const { id, owner, editor } = await cast()
    const slow = await byHand(id, editor.token)
    const ana = await join(id, owner)
    const frame = presence(7, 1, { padding: 'x'.repeat(16_000) })
    // Not all at once: ana gets them back, and must not be too slow as well.
    for (let sent = 0; sent < 10_000; await until(() => ana.frames.length === sent)) {
      for (const until = sent + 500; sent < until; sent++) ana.send(frame)
    }

    // Then it reads on, and finds the end of the connection: code 1013, try again later.
    await closedWith(slow, 1013)
    slow.destroy()
    ana.send(sync(SYNC.update, typed('goes on')))
    await until(async () => (await stored(id)) === 1)
  })
})
