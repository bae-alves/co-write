/** Documents, members and the trash: `classes.json` says which cases there are, `README.md` why. */
import { describe, expect } from 'vitest'
import {
  api,
  call,
  document,
  person,
  PROJECT,
  route,
  sql,
  unique,
  wrongBodies,
  type Person,
} from '../client'

const error = (status: number, message: RegExp) => ({
  status,
  body: { error: expect.stringMatching(message) as string },
})
const MISSING = error(404, /No such document/)
/** Ids are 1–64 letters, digits, `-` and `_`. */
const NO_IDS = ['a.b', 'a'.repeat(65)]
const list = (who: Person, path = '/api/docs') =>
  api<{ id: string; owner: string; role: string; title: string; deletedAt?: number }[]>(
    path,
    undefined,
    who.token,
    'GET',
  )
const trash = (id: string, token?: string) => call('DELETE', `/api/docs/${id}`, { token })
const restore = (id: string, token?: string) => call('POST', `/api/docs/${id}/restore`, { token })
/** As if it had been deleted so long ago. */
const age = (id: string, interval: string) =>
  sql(`UPDATE documents SET deleted_at = now() - interval '${interval}' WHERE id = '${id}'`)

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

describe.skipIf(!PROJECT)('GET /api/docs', () => {
  const given = route('GET /api/docs')
  given('session', 'none', async () => expect((await call('GET', '/api/docs')).status).toBe(401))
  given('document', 'own', async () => {
    const { id, owner } = await cast()
    const [doc, ...others] = await list(owner)
    expect(doc).toEqual({
      id,
      title: 'E2E',
      owner: owner.name,
      role: 'owner',
      updatedAt: expect.any(Number) as number,
    })
    expect(others).toEqual([])
  })
  given('document', 'shared to edit', async () => {
    const { id, owner, editor } = await cast()
    expect(await list(editor)).toMatchObject([{ id, owner: owner.name, role: 'editor' }])
  })
  given('document', 'shared to view', async () => {
    const { id, owner, viewer } = await cast()
    expect(await list(viewer)).toMatchObject([{ id, owner: owner.name, role: 'viewer' }])
  })
  given('document', 'of others', async () =>
    expect(await list((await cast()).stranger)).toEqual([]),
  )
  given('document', 'in the trash', async () => {
    const { id, owner, editor } = await cast()
    await trash(id, owner.token)
    expect(await list(owner)).toEqual([])
    expect(await list(editor)).toEqual([])
  })
})

describe.skipIf(!PROJECT)('POST /api/docs', () => {
  const given = route('POST /api/docs')
  const create = (title: string, token?: string) =>
    call('POST', '/api/docs', { token, body: { title } })
  given('session', 'none', async () => expect((await create('Plan')).status).toBe(401))
  const accepts = async (title: string, stored = title) => {
    const ana = await person()
    expect(await create(title, ana.token)).toMatchObject({
      status: 201,
      body: { title: stored, owner: ana.name, role: 'owner' },
    })
    expect(await list(ana)).toMatchObject([{ title: stored }])
  }
  given('title', '1 character', () => accepts('P'))
  given('title', '200 characters', () => accepts('p'.repeat(200)))
  given('title', 'with spaces around it', () => accepts('  Our plan ', 'Our plan'))
  const refuses = async (title: string) => {
    const ana = await person()
    expect(await create(title, ana.token)).toMatchObject(error(400, /Titles are 1–200 characters/))
    expect(await list(ana)).toEqual([])
  }
  given('title', 'empty', () => refuses(''))
  given('title', 'only spaces', () => refuses('   '))
  given('title', '201 characters', () => refuses('p'.repeat(201)))
  wrongBodies(
    given,
    'POST',
    () => '/api/docs',
    { title: 'Plan' },
    async () => (await person()).token,
  )
})

describe.skipIf(!PROJECT)('GET /api/docs/trash', () => {
  const given = route('GET /api/docs/trash')
  given('session', 'none', async () =>
    expect((await call('GET', '/api/docs/trash')).status).toBe(401),
  )
  given('document', 'own', async () => {
    const { id, owner } = await cast()
    await trash(id, owner.token)
    expect(await list(owner, '/api/docs/trash')).toMatchObject([
      { id, role: 'owner', deletedAt: expect.any(Number) as number },
    ])
  })
  given('document', 'of others', async () => {
    const { id, owner, editor } = await cast()
    await trash(id, owner.token)
    expect(await list(editor, '/api/docs/trash')).toEqual([])
  })
  given('document', 'there for 30 days', async () => {
    const { id, owner } = await cast()
    await trash(id, owner.token)
    await age(id, '30 days 1 minute')
    expect(await list(owner, '/api/docs/trash')).toEqual([])
    expect(
      await sql(`SELECT count(*) FROM documents WHERE id = '${id}'`),
      'it is gone for good',
    ).toBe('0')
  })
})

describe.skipIf(!PROJECT)('DELETE /api/docs/{id}', () => {
  const given = route('DELETE /api/docs/{id}')
  given('session', 'none', async () => expect((await trash((await cast()).id)).status).toBe(401))
  given('caller', 'owner', async () => {
    const { id, owner } = await cast()
    expect((await trash(id, owner.token)).status).toBe(204)
  })
  const refuses = async (role: 'editor' | 'viewer' | 'stranger', answer: object) => {
    const people = await cast()
    expect(await trash(people.id, people[role].token)).toMatchObject(answer)
    expect(await list(people.owner)).toHaveLength(1)
  }
  given('caller', 'editor', () => refuses('editor', error(403, /Only the owner/)))
  given('caller', 'viewer', () => refuses('viewer', error(403, /Only the owner/)))
  given('caller', 'stranger', () => refuses('stranger', MISSING))
  given('document', 'unknown', async () => {
    expect(await trash('nowhere', (await person()).token)).toMatchObject(MISSING)
  })
  given('document', 'not an id', async () => {
    const { token } = await person()
    for (const id of NO_IDS) expect(await trash(id, token)).toMatchObject(MISSING)
  })
  given('document', 'already in the trash', async () => {
    const { id, owner } = await cast()
    await trash(id, owner.token)
    expect(await trash(id, owner.token)).toMatchObject(MISSING)
  })
})

describe.skipIf(!PROJECT)('POST /api/docs/{id}/restore', () => {
  const given = route('POST /api/docs/{id}/restore')
  const GONE = error(404, /not in your trash any more/)
  const trashed = async () => {
    const people = await cast()
    await trash(people.id, people.owner.token)
    return people
  }
  given('session', 'none', async () =>
    expect((await restore((await trashed()).id)).status).toBe(401),
  )
  given('caller', 'owner', async () => {
    const { id, owner, editor } = await trashed()
    expect((await restore(id, owner.token)).status).toBe(204)
    expect(await list(owner)).toMatchObject([{ id }])
    expect(await list(editor), 'its members are back, too').toMatchObject([{ id, role: 'editor' }])
    expect(await list(owner, '/api/docs/trash')).toEqual([])
  })
  given('caller', 'editor', async () => {
    const { id, editor } = await trashed()
    expect(await restore(id, editor.token)).toMatchObject(GONE)
  })
  given('document', 'unknown', async () => {
    expect(await restore('nowhere', (await person()).token)).toMatchObject(GONE)
  })
  given('document', 'not an id', async () => {
    const { token } = await person()
    for (const id of NO_IDS) expect(await restore(id, token)).toMatchObject(GONE)
  })
  given('document', 'not in the trash', async () => {
    const { id, owner } = await cast()
    expect(await restore(id, owner.token)).toMatchObject(GONE)
  })
  given('document', 'there for almost 30 days', async () => {
    const { id, owner } = await trashed()
    await age(id, '29 days 23 hours 59 minutes')
    expect((await restore(id, owner.token)).status).toBe(204)
  })
  given('document', 'there for 30 days', async () => {
    const { id, owner } = await trashed()
    await age(id, '30 days 1 minute')
    expect(await restore(id, owner.token)).toMatchObject(GONE)
  })
})

const members = (id: string) => `/api/docs/${id}/members`

describe.skipIf(!PROJECT)('PUT /api/docs/{id}/members', () => {
  const given = route('PUT /api/docs/{id}/members')
  const invite = (id: string, token: string | undefined, username: string, role = 'editor') =>
    call('PUT', members(id), { token, body: { username, role } })
  given('session', 'none', async () => {
    const { id, stranger } = await cast()
    expect((await invite(id, undefined, stranger.name)).status).toBe(401)
  })
  given('caller', 'owner', async () => {
    const { id, owner, stranger } = await cast()
    expect((await invite(id, owner.token, stranger.name)).status).toBe(204)
    expect(await list(stranger)).toMatchObject([{ id, role: 'editor' }])
  })
  const refuses = async (role: 'editor' | 'viewer' | 'stranger', answer: object) => {
    const people = await cast()
    expect(await invite(people.id, people[role].token, people.stranger.name)).toMatchObject(answer)
    expect(await list(people.stranger)).toEqual([])
  }
  given('caller', 'editor', () => refuses('editor', error(403, /Only the owner/)))
  given('caller', 'viewer', () => refuses('viewer', error(403, /Only the owner/)))
  given('caller', 'stranger', () => refuses('stranger', MISSING))
  given('document', 'unknown', async () => {
    const [ana, bo] = [await person(), await person()]
    expect(await invite('nowhere', ana.token, bo.name)).toMatchObject(MISSING)
  })
  given('document', 'not an id', async () => {
    const [ana, bo] = [await person(), await person()]
    for (const id of NO_IDS) expect(await invite(id, ana.token, bo.name)).toMatchObject(MISSING)
  })
  given('document', 'in the trash', async () => {
    const { id, owner, stranger } = await cast()
    await trash(id, owner.token)
    expect(await invite(id, owner.token, stranger.name)).toMatchObject(MISSING)
  })
  given('username', 'known', async () => {
    const { id, owner, stranger } = await cast()
    expect((await invite(id, owner.token, stranger.name)).status).toBe(204)
  })
  given('username', 'in capitals', async () => {
    const { id, owner, stranger } = await cast()
    expect((await invite(id, owner.token, ` ${stranger.name.toUpperCase()}`)).status).toBe(204)
    expect(await list(stranger)).toMatchObject([{ id }])
  })
  given('username', 'unknown', async () => {
    const { id, owner } = await cast()
    expect(await invite(id, owner.token, unique())).toMatchObject(
      error(404, /No user with that name/),
    )
  })
  given('username', 'their own', async () => {
    const { id, owner } = await cast()
    expect(await invite(id, owner.token, owner.name)).toMatchObject(error(400, /already own/))
    expect(await list(owner)).toMatchObject([{ role: 'owner' }])
  })
  given('role', 'editor', async () => {
    const { id, owner, viewer } = await cast()
    expect((await invite(id, owner.token, viewer.name, 'editor')).status).toBe(204)
    expect(await list(viewer)).toMatchObject([{ role: 'editor' }])
  })
  given('role', 'viewer', async () => {
    const { id, owner, editor } = await cast()
    expect((await invite(id, owner.token, editor.name, 'viewer')).status).toBe(204)
    expect(await list(editor)).toMatchObject([{ role: 'viewer' }])
  })
  given('role', 'owner', async () => {
    const { id, owner, viewer } = await cast()
    expect((await invite(id, owner.token, viewer.name, 'owner')).status).toBe(204)
    expect(await list(viewer)).toMatchObject([{ owner: viewer.name, role: 'owner' }])
    expect(await list(owner), 'who had it stays').toMatchObject([
      { owner: viewer.name, role: 'editor' },
    ])
  })
  given('role', 'another word', async () => {
    const { id, owner, stranger } = await cast()
    for (const role of ['admin', 'Editor', '']) {
      expect(await invite(id, owner.token, stranger.name, role)).toMatchObject(
        error(400, /Role must be/),
      )
    }
  })
  let shared: Awaited<ReturnType<typeof cast>> | undefined
  const once = async () => (shared ??= await cast())
  wrongBodies(
    given,
    'PUT',
    async () => members((await once()).id),
    { username: 'x', role: 'editor' },
    async () => (await once()).owner.token,
  )
})

describe.skipIf(!PROJECT)('DELETE /api/docs/{id}/members/{username}', () => {
  const given = route('DELETE /api/docs/{id}/members/{username}')
  const remove = (id: string, token: string | undefined, username: string) =>
    call('DELETE', `${members(id)}/${encodeURIComponent(username)}`, { token })
  given('session', 'none', async () => {
    const { id, editor } = await cast()
    expect((await remove(id, undefined, editor.name)).status).toBe(401)
  })
  const removes = async (name: (username: string) => string) => {
    const { id, owner, editor, viewer } = await cast()
    expect((await remove(id, owner.token, name(editor.name))).status).toBe(204)
    expect(await list(editor)).toEqual([])
    expect(await list(viewer), 'nobody else goes').toHaveLength(1)
  }
  given('caller', 'owner', () => removes((name) => name))
  const refuses = async (role: 'editor' | 'viewer' | 'stranger', answer: object) => {
    const people = await cast()
    expect(await remove(people.id, people[role].token, people.editor.name)).toMatchObject(answer)
    expect(await list(people.editor)).toHaveLength(1)
  }
  given('caller', 'editor', () => refuses('editor', error(403, /Only the owner/)))
  given('caller', 'viewer', () => refuses('viewer', error(403, /Only the owner/)))
  given('caller', 'stranger', () => refuses('stranger', MISSING))
  given('document', 'unknown', async () => {
    const [ana, bo] = [await person(), await person()]
    expect(await remove('nowhere', ana.token, bo.name)).toMatchObject(MISSING)
  })
  given('document', 'not an id', async () => {
    const [ana, bo] = [await person(), await person()]
    for (const id of NO_IDS) expect(await remove(id, ana.token, bo.name)).toMatchObject(MISSING)
  })
  given('document', 'in the trash', async () => {
    const { id, owner, editor } = await cast()
    await trash(id, owner.token)
    expect(await remove(id, owner.token, editor.name)).toMatchObject(MISSING)
  })
  given('username', 'a member', () => removes((name) => name))
  given('username', 'in capitals', () => removes((name) => name.toUpperCase()))
  given('username', 'no member', async () => {
    const { id, owner, stranger } = await cast()
    expect(await remove(id, owner.token, stranger.name)).toMatchObject(error(404, /has no access/))
  })
  given('username', 'unknown', async () => {
    const { id, owner } = await cast()
    expect(await remove(id, owner.token, unique())).toMatchObject(error(404, /has no access/))
  })
  given('username', 'their own', async () => {
    const { id, owner } = await cast()
    expect(await remove(id, owner.token, owner.name)).toMatchObject(error(400, /Hand the document/))
    expect(await list(owner)).toHaveLength(1)
  })
})
