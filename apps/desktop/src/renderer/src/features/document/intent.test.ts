import type { Role } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import { colorFor, createDocumentIntents } from './intent'
import { useDocument } from './model'
import type {
  ConnectionStatus,
  DocumentRepository,
  LocalSession,
  Peer,
  RemoteSession,
} from './repository'

function emitter<T extends unknown[]>() {
  const listeners = new Set<(...args: T) => void>()
  return {
    on: (listener: (...args: T) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    emit: (...args: T) => listeners.forEach((listener) => listener(...args)),
    get size() {
      return listeners.size
    },
  }
}

function fakeBase(initial: string) {
  const doc = new Y.Doc()
  const ytext = doc.getText('content')
  ytext.insert(0, initial)
  const changes = emitter<[string]>()
  ytext.observe(() => changes.emit(ytext.toString()))
  return {
    binding: { ytext, awareness: new Awareness(doc), undoManager: new Y.UndoManager(ytext) },
    text: () => ytext.toString(),
    onTextChange: changes.on,
    replaceText: (text: string) => {
      ytext.delete(0, ytext.length)
      ytext.insert(0, text)
    },
    close: vi.fn(async () => {}),
    type: (text: string) => ytext.insert(ytext.length, text),
  }
}

function fakeLocal(path: string, disk: string) {
  const base = fakeBase(disk)
  let baseText = disk
  let onDisk = disk
  const session = {
    ...base,
    kind: 'local' as const,
    path,
    baseText: () => baseText,
    save: vi.fn(async () => {
      onDisk = base.text()
      baseText = onDisk
    }),
    readDisk: async () => onDisk,
    reload: (text: string) => {
      base.replaceText(text)
      baseText = text
    },
    setDisk: (text: string) => (onDisk = text),
  }
  return session satisfies LocalSession
}

function fakeRemote(docId: string, initial = '') {
  const base = fakeBase(initial)
  const status = emitter<[ConnectionStatus]>()
  const synced = emitter<[]>()
  const closed = emitter<[number, string]>()
  const peers = emitter<[readonly Peer[]]>()
  const role = emitter<[Role]>()
  const session = {
    ...base,
    kind: 'remote' as const,
    docId,
    onStatus: status.on,
    onSynced: synced.on,
    onClosed: closed.on,
    onPeers: peers.on,
    onRole: role.on,
    role,
    status,
    synced,
    closed,
    peers,
  }
  return session satisfies RemoteSession
}

const state = () => useDocument.getState().state

function setup(options: { repository?: Partial<DocumentRepository>; token?: string | null } = {}) {
  const preview = { opened: vi.fn(), imageOpened: vi.fn(), textChanged: vi.fn(), clear: vi.fn() }
  const sessionRejected = vi.fn()
  const repository: DocumentRepository = {
    openLocal: async (path) => fakeLocal(path, '# disk'),
    openRemote: async (docId) => fakeRemote(docId),
    ...options.repository,
  }
  const token = options.token === undefined ? 'tok' : options.token
  const intents = createDocumentIntents({
    model: useDocument,
    repository,
    identity: () => (token ? { username: 'ana', token } : null),
    preview,
    sessionRejected,
  })
  return { intents, preview, sessionRejected }
}

beforeEach(() => {
  useDocument.setState(useDocument.getInitialState(), true)
})

describe('local documents', () => {
  it('opens a file, shows it in the preview and exposes the binding', async () => {
    const { intents, preview } = setup()
    await intents.openLocal('notes/a.md')
    expect(state()).toMatchObject({
      tag: 'local',
      title: 'a.md',
      ref: { kind: 'local', path: 'notes/a.md' },
      kind: 'markdown',
      dirty: false,
    })
    expect(preview.opened).toHaveBeenCalledExactlyOnceWith('markdown', '# disk')
    expect(intents.binding()?.ytext.toString()).toBe('# disk')
  })

  it.each([
    ['img/logo.svg', 'svg'],
    ['docs/flow.mmd', 'mermaid'],
    ['docs/classes.puml', 'plantuml'],
  ])('opens %s as text too', async (path, kind) => {
    const { intents, preview } = setup()
    await intents.openLocal(path)
    expect(state()).toMatchObject({ tag: 'local', kind, title: path.split('/')[1] })
    expect(preview.opened).toHaveBeenCalledExactlyOnceWith(kind, '# disk')
  })

  describe('image files', () => {
    it('open without text: nothing to edit, save or share', async () => {
      const openLocal = vi.fn()
      const { intents, preview } = setup({ repository: { openLocal } })
      await intents.openLocal('img/photo.png')
      expect(state()).toEqual({
        tag: 'image',
        ref: { kind: 'local', path: 'img/photo.png' },
        title: 'photo.png',
      })
      expect(preview.imageOpened).toHaveBeenCalledExactlyOnceWith('img/photo.png')
      expect(openLocal).not.toHaveBeenCalled()
      expect(intents.binding()).toBeNull()
      expect(intents.text()).toBeNull()
      const before = state()
      await intents.save()
      await intents.fileChangedOnDisk('img/photo.png')
      await intents.openLocal('img/photo.png') // again
      expect(state()).toBe(before)
      expect(preview.imageOpened).toHaveBeenCalledOnce()
    })

    it('close the document before them, and are left for the next one', async () => {
      const first = fakeLocal('a.md', 'x')
      const { intents, preview } = setup({ repository: { openLocal: async () => first } })
      await intents.openLocal('a.md')
      await intents.openLocal('b.png')
      expect(first.close).toHaveBeenCalledOnce()
      await intents.openLocal('a.md')
      expect(state()).toMatchObject({ tag: 'local', title: 'a.md' })
      await intents.openLocal('b.png')
      await intents.close()
      expect(state()).toEqual({ tag: 'empty' })
      expect(preview.clear).toHaveBeenCalled()
    })

    it('lose to a document opened right after them, and win over one still loading', async () => {
      let finish: (session: LocalSession) => void = () => {}
      const slow = new Promise<LocalSession>((resolve) => (finish = resolve))
      const session = fakeLocal('a.md', 'x')
      const { intents, preview } = setup({ repository: { openLocal: () => slow } })
      const opening = intents.openLocal('a.md')
      await vi.waitFor(() => expect(state().tag).toBe('loading'))
      await intents.openLocal('b.png')
      finish(session)
      await opening
      expect(state()).toMatchObject({ tag: 'image', title: 'b.png' })
      expect(session.close).toHaveBeenCalledOnce()

      const image = intents.openLocal('c.png')
      const next = intents.openLocal('a.md')
      await Promise.all([image, next])
      expect(state()).toMatchObject({ tag: 'local', title: 'a.md' })
      expect(preview.imageOpened).not.toHaveBeenCalledWith('c.png')
    })
  })

  it('tracks dirtiness and clears it on save', async () => {
    const session = fakeLocal('a.md', 'x')
    const { intents, preview } = setup({ repository: { openLocal: async () => session } })
    await intents.openLocal('a.md')
    session.type('y')
    expect(state()).toMatchObject({ dirty: true })
    expect(preview.textChanged).toHaveBeenLastCalledWith('xy')
    await intents.save()
    expect(session.save).toHaveBeenCalled()
    expect(state()).toMatchObject({ dirty: false, saving: false })
  })

  it('reports a failed save and stays dirty', async () => {
    const session = fakeLocal('a.md', 'x')
    session.save.mockRejectedValueOnce(new Error('disk full'))
    const { intents } = setup({ repository: { openLocal: async () => session } })
    await intents.openLocal('a.md')
    session.type('y')
    await intents.save()
    expect(state()).toMatchObject({ dirty: true, saving: false, saveError: 'disk full' })
  })

  it('reloads a clean file that changed on disk', async () => {
    const session = fakeLocal('a.md', 'old')
    const { intents } = setup({ repository: { openLocal: async () => session } })
    await intents.openLocal('a.md')
    session.setDisk('new')
    await intents.fileChangedOnDisk('a.md')
    expect(session.text()).toBe('new')
    expect(state()).toMatchObject({ dirty: false, diskChanged: false })
  })

  it('keeps unsaved edits when the file changes on disk, and flags it', async () => {
    const session = fakeLocal('a.md', 'old')
    const { intents } = setup({ repository: { openLocal: async () => session } })
    await intents.openLocal('a.md')
    session.type('!')
    session.setDisk('theirs')
    await intents.fileChangedOnDisk('a.md')
    expect(session.text()).toBe('old!')
    expect(state()).toMatchObject({ dirty: true, diskChanged: true })
  })

  it('ignores change events caused by its own save', async () => {
    const session = fakeLocal('a.md', 'old')
    const { intents } = setup({ repository: { openLocal: async () => session } })
    await intents.openLocal('a.md')
    session.type('!')
    await intents.save()
    await intents.fileChangedOnDisk('a.md')
    expect(state()).toMatchObject({ dirty: false, diskChanged: false })
  })

  it('reports files that cannot be opened', async () => {
    const { intents } = setup({
      repository: {
        openLocal: async () => {
          throw new Error('Path is outside the project')
        },
      },
    })
    await intents.openLocal('../x.md')
    expect(state()).toMatchObject({ tag: 'failed', reason: 'Path is outside the project' })
  })

  it('closes the previous document when another one opens', async () => {
    const first = fakeLocal('a.md', 'a')
    const second = fakeLocal('b.md', 'b')
    const sessions = [first, second]
    const { intents, preview } = setup({
      repository: { openLocal: async () => sessions.shift()! },
    })
    await intents.openLocal('a.md')
    preview.clear.mockClear()
    await intents.openLocal('b.md')
    expect(first.close).toHaveBeenCalled()
    expect(preview.opened).toHaveBeenCalledTimes(2) // which starts a new preview
    expect(state()).toMatchObject({ title: 'b.md' })
  })

  it('lets the last of two overlapping opens win', async () => {
    let releaseFirst!: () => void
    const first = fakeLocal('a.md', 'a')
    const { intents } = setup({
      repository: {
        openLocal: (path) =>
          path === 'a.md'
            ? new Promise((resolve) => (releaseFirst = () => resolve(first)))
            : Promise.resolve(fakeLocal(path, 'b')),
      },
    })
    const slow = intents.openLocal('a.md')
    await new Promise((resolve) => setTimeout(resolve)) // the first open is now waiting on disk
    await intents.openLocal('b.md')
    releaseFirst()
    await slow
    expect(state()).toMatchObject({ tag: 'local', title: 'b.md' })
    expect(first.close).toHaveBeenCalled()
  })
})

describe('remote documents', () => {
  it('needs a signed-in user', async () => {
    const { intents } = setup({ token: null })
    await intents.openRemote('d1', 'Doc', 'editor')
    expect(state()).toMatchObject({ tag: 'failed', reason: 'Sign in to open shared documents.' })
  })

  it('goes connecting → synced → offline → synced', async () => {
    const session = fakeRemote('d1')
    const { intents } = setup({ repository: { openRemote: async () => session } })
    await intents.openRemote('d1', 'Doc', 'editor')
    expect(state()).toMatchObject({ tag: 'connecting', role: 'editor', title: 'Doc' })
    session.synced.emit()
    expect(state().tag).toBe('synced')
    session.status.emit('disconnected')
    expect(state().tag).toBe('offline')
    session.status.emit('connecting')
    expect(state().tag).toBe('offline')
    session.synced.emit()
    expect(state().tag).toBe('synced')
  })

  it('shows who else is in the document', async () => {
    const session = fakeRemote('d1')
    const { intents } = setup({ repository: { openRemote: async () => session } })
    await intents.openRemote('d1', 'Doc', 'editor')
    session.peers.emit([{ clientId: 7, name: 'bo', color: '#fff' }])
    expect(state()).toMatchObject({ peers: [{ clientId: 7, name: 'bo' }] })
  })

  it('seeds an empty document once, after the first sync', async () => {
    const session = fakeRemote('d1')
    const { intents } = setup({ repository: { openRemote: async () => session } })
    await intents.openRemote('d1', 'Doc', 'owner', '# from file')
    expect(session.text()).toBe('')
    session.synced.emit()
    expect(session.text()).toBe('# from file')
    session.replaceText('edited')
    session.synced.emit()
    expect(session.text()).toBe('edited')
  })

  it('does not seed a document that turned out to have content', async () => {
    const session = fakeRemote('d1', 'existing')
    const { intents } = setup({ repository: { openRemote: async () => session } })
    await intents.openRemote('d1', 'Doc', 'owner', 'seed')
    session.synced.emit()
    expect(session.text()).toBe('existing')
  })

  it('stops for good when the server rejects the session', async () => {
    const session = fakeRemote('d1')
    const { intents, sessionRejected } = setup({
      repository: { openRemote: async () => session },
    })
    await intents.openRemote('d1', 'Doc', 'editor')
    session.closed.emit(4401, '')
    expect(state()).toMatchObject({ tag: 'closed', reason: expect.stringContaining('expired') })
    expect(sessionRejected).toHaveBeenCalled()
  })

  it('explains a revoked access', async () => {
    const session = fakeRemote('d1')
    const { intents, sessionRejected } = setup({
      repository: { openRemote: async () => session },
    })
    await intents.openRemote('d1', 'Doc', 'editor')
    session.closed.emit(4403, '')
    expect(state()).toMatchObject({ tag: 'closed', reason: expect.stringContaining('access') })
    expect(sessionRejected).not.toHaveBeenCalled()
  })

  it('follows a role change the server reports on reconnecting', async () => {
    const session = fakeRemote('d1')
    const { intents } = setup({ repository: { openRemote: async () => session } })
    await intents.openRemote('d1', 'Doc', 'viewer')
    session.status.emit('connected')
    session.synced.emit()
    session.role.emit('editor')
    expect(state()).toMatchObject({ tag: 'synced', role: 'editor' })
  })

  it('unsubscribes and clears the preview on close', async () => {
    const session = fakeRemote('d1')
    const { intents, preview } = setup({ repository: { openRemote: async () => session } })
    await intents.openRemote('d1', 'Doc', 'editor')
    await intents.close()
    expect(session.close).toHaveBeenCalled()
    expect(session.synced.size).toBe(0)
    expect(preview.clear).toHaveBeenCalled()
    expect(state()).toEqual({ tag: 'empty' })
    expect(intents.binding()).toBeNull()
  })
})

describe('colorFor', () => {
  it('is stable per name', () => {
    expect(colorFor('ana')).toBe(colorFor('ana'))
    expect(colorFor('ana')).toMatch(/^#[0-9A-F]{6}$/)
  })
})
