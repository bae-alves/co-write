import type { OpenedFile, Role } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import type { Settings } from '@/kit/settings'
import { colorFor, createDocumentIntents } from './intent'
import { useDocument, useTabs } from './model'
import type {
  ConnectionStatus,
  DocumentRepository,
  LocalSession,
  Peer,
  RemoteSession,
  SharedFile,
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
    flush: vi.fn(async () => {}),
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
    isDirty: () => base.text() !== baseText,
    saveAs: vi.fn(async (): Promise<OpenedFile | null> => null),
    revert: vi.fn((text: string) => {
      base.replaceText(text)
      baseText = text
    }),
    save: vi.fn(async () => {
      onDisk = base.text()
      baseText = onDisk
    }),
    saveUnchanged: vi.fn(async () => {
      if (onDisk !== baseText) return false
      onDisk = base.text()
      baseText = onDisk
      return true
    }),
    readDisk: async () => onDisk,
    reload: (text: string) => {
      base.replaceText(text)
      baseText = text
    },
    setDisk: (text: string) => (onDisk = text),
    onDisk: () => onDisk,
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
  const named = emitter<[]>()
  let name: string | null = null
  const session = {
    ...base,
    kind: 'remote' as const,
    docId,
    onStatus: status.on,
    onSynced: synced.on,
    onClosed: closed.on,
    onPeers: peers.on,
    onRole: role.on,
    fileName: () => name,
    onFileName: named.on,
    fill(file: SharedFile) {
      base.replaceText(file.text)
      name = file.name
      if (name !== null) named.emit()
    },
    role,
    status,
    synced,
    closed,
    peers,
  }
  return session satisfies RemoteSession
}

const state = () => useDocument.getState().state
/** The titles of the tabs, with the shown one in brackets. */
const tabs = () => {
  const now = useTabs.getState().state
  if (now.tag === 'none') return []
  return now.tabs.map(({ key, title }) => (key === now.active ? `[${title}]` : title))
}
const keyOf = (title: string) => {
  const now = useTabs.getState().state
  return now.tag === 'open' ? now.tabs.find((tab) => tab.title === title)!.key : -1
}

interface SetupOptions {
  repository?: Partial<DocumentRepository>
  token?: string | null
  autoSave?: Settings['autoSave']
}

function setup(options: SetupOptions = {}) {
  const preview = {
    opened: vi.fn(),
    fileOpened: vi.fn(),
    textChanged: vi.fn(),
    showLine: vi.fn(),
    line: vi.fn(() => 1),
    clear: vi.fn(),
  }
  const sessionRejected = vi.fn()
  const pending: { task: () => void; ms: number }[] = []
  const project = { open: true }
  const editor = {
    line: vi.fn((): number | null => 7),
    shows: vi.fn(() => true),
    reveal: vi.fn(),
    placeCursor: vi.fn(),
    detach: vi.fn(),
    keepLine: vi.fn((change: () => void) => change()),
  }
  const repository: DocumentRepository = {
    openLocal: async (path) => fakeLocal(path, '# disk'),
    openRemote: async (docId) => fakeRemote(docId),
    ...options.repository,
  }
  const token = options.token === undefined ? 'tok' : options.token
  const intents = createDocumentIntents({
    model: useDocument,
    tabs: useTabs,
    repository,
    identity: () => (token ? { username: 'ana', token } : null),
    preview,
    editor,
    sessionRejected,
    autoSave: () => options.autoSave ?? 'off',
    projectIsOpen: () => project.open,
    schedule: (task, ms) => {
      const entry = { task, ms }
      pending.push(entry)
      return () => void (pending.includes(entry) && pending.splice(pending.indexOf(entry), 1))
    },
  })
  const flush = async () => {
    pending.splice(0).forEach(({ task }) => task())
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { intents, preview, editor, sessionRejected, pending, flush, project }
}

beforeEach(() => {
  useDocument.setState(useDocument.getInitialState(), true)
  useTabs.setState(useTabs.getInitialState(), true)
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
    expect(preview.opened).toHaveBeenCalledExactlyOnceWith('markdown', '# disk', 1)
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
    expect(preview.opened).toHaveBeenCalledExactlyOnceWith(kind, '# disk', 1)
  })

  describe('image files', () => {
    it('open without text: nothing to edit, save or share', async () => {
      const openLocal = vi.fn()
      const { intents, preview } = setup({ repository: { openLocal } })
      await intents.openLocal('img/photo.png')
      expect(state()).toEqual({
        tag: 'viewed',
        ref: { kind: 'local', path: 'img/photo.png' },
        title: 'photo.png',
      })
      expect(preview.fileOpened).toHaveBeenCalledExactlyOnceWith('img/photo.png')
      expect(openLocal).not.toHaveBeenCalled()
      expect(intents.binding()).toBeNull()
      expect(intents.text()).toBeNull()
      const before = state()
      await intents.save()
      await intents.fileChangedOnDisk('img/photo.png')
      await intents.openLocal('img/photo.png') // again
      expect(state()).toBe(before)
      expect(preview.fileOpened).toHaveBeenCalledOnce()
    })

    it('are like PDF files in this', async () => {
      const { intents, preview } = setup()
      await intents.openLocal('paper.pdf')
      expect(state()).toMatchObject({ tag: 'viewed', title: 'paper.pdf' })
      expect(preview.fileOpened).toHaveBeenCalledExactlyOnceWith('paper.pdf')
    })

    it('open next to documents', async () => {
      const first = fakeLocal('a.md', 'x')
      const { intents, preview } = setup({ repository: { openLocal: async () => first } })
      await intents.openLocal('a.md')
      await intents.openLocal('b.png')
      expect(tabs()).toEqual(['a.md', '[b.png]'])
      expect(first.close).not.toHaveBeenCalled()
      await intents.close()
      expect(state()).toMatchObject({ tag: 'local', title: 'a.md' })
      await intents.openLocal('b.png')
      preview.clear.mockClear()
      await intents.closeAll()
      expect(state()).toEqual({ tag: 'empty' })
      expect(preview.clear).toHaveBeenCalled()
    })

    it('are shown while a document opened before them is still loading', async () => {
      let finish: (session: LocalSession) => void = () => {}
      const slow = new Promise<LocalSession>((resolve) => (finish = resolve))
      const session = fakeLocal('a.md', 'x')
      const { intents, preview } = setup({ repository: { openLocal: () => slow } })
      const opening = intents.openLocal('a.md')
      await vi.waitFor(() => expect(state().tag).toBe('loading'))
      await intents.openLocal('b.png')
      finish(session)
      await opening
      expect(state()).toMatchObject({ tag: 'viewed', title: 'b.png' })
      expect(preview.opened).not.toHaveBeenCalled()
      await intents.openLocal('a.md')
      expect(state()).toMatchObject({ tag: 'local', title: 'a.md' })
      expect(preview.opened).toHaveBeenCalledOnce()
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

  it('saves once at a time, and over a file that changed on disk', async () => {
    const session = fakeLocal('a.md', 'one')
    const { intents } = setup({ repository: { openLocal: async () => session } })
    await intents.openLocal('a.md')
    session.type(' two')
    session.setDisk('other')
    await intents.fileChangedOnDisk('a.md')
    expect(state()).toMatchObject({ diskChanged: true })
    await Promise.all([intents.save(), intents.save()])
    expect(session.save).toHaveBeenCalledOnce()
    expect(state()).toMatchObject({ diskChanged: false, dirty: false })
  })

  it('reports a failed save and stays dirty', async () => {
    const session = fakeLocal('a.md', 'x')
    session.save.mockRejectedValueOnce(new Error('disk full'))
    const { intents } = setup({ repository: { openLocal: async () => session } })
    await intents.openLocal('a.md')
    session.type('y')
    await intents.save()
    expect(state()).toMatchObject({ dirty: true, saving: false, error: 'Not saved: disk full' })
    await intents.save()
    expect(state()).toMatchObject({ dirty: false, error: null })
  })

  describe('saving without being asked', () => {
    const open = async (autoSave: Settings['autoSave']) => {
      const session = fakeLocal('a.md', 'x')
      const other = fakeLocal('b.md', 'x')
      const kit = setup({
        autoSave,
        repository: { openLocal: async (path) => (path === 'a.md' ? session : other) },
      })
      await kit.intents.openLocal('a.md')
      return { ...kit, session, other }
    }

    it('saves a second after the last change', async () => {
      const { session, pending, flush } = await open('delay')
      expect(pending).toEqual([])
      session.type('y')
      session.type('z')
      expect(pending.map(({ ms }) => ms)).toEqual([1000])
      expect(session.saveUnchanged).not.toHaveBeenCalled()
      await flush()
      expect(session.onDisk()).toBe('xyz')
      expect(state()).toMatchObject({ dirty: false, saving: false, error: null })
      expect(pending).toEqual([])
    })

    it('saves when the focus leaves, if there is something to save', async () => {
      const { intents, session, pending } = await open('blur')
      await intents.focusLeft()
      expect(session.saveUnchanged).not.toHaveBeenCalled()
      session.type('y')
      expect(pending).toEqual([])
      await intents.focusLeft()
      expect(session.onDisk()).toBe('xy')
      expect(state()).toMatchObject({ dirty: false })
    })

    it.each(['off', 'delay'] as const)('%s: is not about the focus', async (mode) => {
      const { intents, session } = await open(mode)
      session.type('y')
      await intents.focusLeft()
      expect(session.onDisk()).toBe('x')
    })

    it('off: leaves that to the user', async () => {
      const { intents, session, pending } = await open('off')
      session.type('y')
      expect(pending).toEqual([])
      await intents.flush()
      await intents.close()
      expect(session.saveUnchanged).not.toHaveBeenCalled()
    })

    it('never decides a conflict', async () => {
      const { intents, session, flush } = await open('delay')
      session.type('y')
      session.setDisk('other')
      await flush() // nobody has noticed yet
      expect(session.onDisk()).toBe('other')
      expect(state()).toMatchObject({ dirty: true, saving: false, diskChanged: true })
      session.saveUnchanged.mockClear()
      session.type('z')
      await flush()
      await intents.flush()
      expect(session.saveUnchanged).not.toHaveBeenCalled()
      await intents.save()
      expect(session.onDisk()).toBe('xyz')
      session.type('!')
      await flush()
      expect(session.onDisk()).toBe('xyz!')
      session.setDisk('other')
      session.type('?')
      await intents.fileChangedOnDisk('a.md')
      session.saveUnchanged.mockClear()
      await intents.close()
      expect(session.saveUnchanged).not.toHaveBeenCalled()
    })

    it('waits for a save that is under way', async () => {
      const { intents, session, pending, flush } = await open('delay')
      let done = () => {}
      session.save.mockImplementationOnce(() => new Promise((resolve) => (done = resolve)))
      session.type('y')
      const saving = intents.save()
      session.type('z')
      await flush()
      expect(session.saveUnchanged).not.toHaveBeenCalled()
      expect(pending).toHaveLength(1)
      done()
      await saving
      await flush()
      expect(session.onDisk()).toBe('xyz')
    })

    it('says why it failed, and tries again after the next change', async () => {
      const { session, pending, flush } = await open('delay')
      session.saveUnchanged.mockRejectedValueOnce(new Error('disk full'))
      session.type('y')
      await flush()
      expect(state()).toMatchObject({ dirty: true, error: 'Not saved: disk full' })
      expect(pending).toEqual([])
      session.type('z')
      await flush()
      expect(state()).toMatchObject({ dirty: false, error: null })
    })

    it.each(['delay', 'blur'] as const)(
      '%s: saves a file before it is moved, wherever that began',
      async (mode) => {
        for (const leaves of [false, true]) {
          const { intents, session, pending } = await open(mode)
          const order: string[] = []
          let done = () => {}
          session.saveUnchanged.mockImplementationOnce(() => {
            order.push('save')
            return new Promise((resolve) => (done = () => resolve(true)))
          })
          session.close.mockImplementation(async () => void order.push('close'))
          session.type('y')
          if (leaves) await intents.openLocal('b.md')
          const moving = intents.whileMoving('a.md', 'c.md', async () => void order.push('move'))
          // Both at once: a window that is closing waits for nothing.
          expect(order).toEqual(['save', 'close'])
          expect(pending).toEqual([])
          await new Promise((resolve) => setTimeout(resolve, 0))
          expect(order).toEqual(['save', 'close']) // or the old file would be written once more
          done()
          await moving
          expect(order).toEqual(['save', 'close', 'move'])
          await intents.closeAll()
        }
      },
    )

    it('writes nothing once another folder may be open, where paths mean other files', async () => {
      const { intents, session, project, flush, pending } = await open('delay')
      session.type('y')
      project.open = false // it is being replaced
      await flush()
      await intents.focusLeft()
      expect(session.onDisk()).toBe('x')
      session.type('z')
      await intents.leaveProject()
      expect(session.saveUnchanged).not.toHaveBeenCalled()
      expect(pending).toEqual([])
    })

    it('blur: writes nothing then either', async () => {
      const { intents, session, project } = await open('blur')
      session.type('y')
      project.open = false
      await intents.focusLeft()
      expect(session.saveUnchanged).not.toHaveBeenCalled()
    })

    it('saves before that, along with the draft', async () => {
      const { intents, session, project, pending } = await open('delay')
      session.type('y')
      project.open = false
      await intents.flush() // main still has the old folder
      expect(session.onDisk()).toBe('xy')
      expect(session.flush).toHaveBeenCalledOnce()
      expect(pending).toEqual([])
    })

    it('has nothing to do with shared documents', async () => {
      const remote = fakeRemote('doc1')
      const { intents, pending } = setup({
        autoSave: 'delay',
        repository: { openRemote: async () => remote },
      })
      await intents.openRemote('doc1', 'Notes', 'editor')
      remote.type('y')
      expect(pending).toEqual([])
      await intents.focusLeft()
      await intents.close()
    })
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

  describe('opening at a place', () => {
    const place = { line: 3, match: { col: 2, length: 4 } }

    it('hands it to the editor that opens, once', async () => {
      const { intents, editor } = setup()
      await intents.openLocal('a.md', place)
      expect(intents.takePlace()).toEqual(place)
      expect(intents.takePlace()).toBeNull()
      expect(editor.reveal).not.toHaveBeenCalled()
    })

    it('hands it to the editor of a tab that is shown again', async () => {
      const { intents, editor } = setup()
      await intents.openLocal('a.md')
      await intents.openLocal('b.md')
      await intents.openLocal('a.md', place)
      expect(editor.reveal).not.toHaveBeenCalled()
      expect(intents.takePlace(keyOf('b.md'))).toBeNull()
      expect(intents.takePlace(keyOf('a.md'))).toEqual(place)
    })

    it('shows it in the document that is open already', async () => {
      const { intents, editor } = setup()
      await intents.openLocal('a.md')
      await intents.openLocal('a.md', place)
      expect(editor.reveal).toHaveBeenCalledExactlyOnceWith(place)
      expect(intents.takePlace()).toBeNull()
    })

    it('is forgotten with the document it was for', async () => {
      const { intents } = setup()
      await intents.openLocal('a.md', place)
      const key = keyOf('a.md')
      await intents.close()
      expect(intents.takePlace(key)).toBeNull()
      await intents.openLocal('a.md')
      expect(intents.takePlace()).toBeNull()
    })
  })

  it('knows what was opened last, each once, but not what failed to open', async () => {
    const { intents } = setup({
      repository: {
        openLocal: async (path) =>
          path === 'bad.md' ? Promise.reject(new Error('no')) : fakeLocal(path, ''),
      },
    })
    expect(intents.recentlyOpened()).toEqual([])
    for (const path of ['a.md', 'b.md', 'bad.md', 'p.png', 'a.md']) await intents.openLocal(path)
    await intents.openRemote('doc1', 'Notes', 'editor')
    await intents.closeAll()
    expect(intents.recentlyOpened()).toEqual([
      { kind: 'remote', docId: 'doc1' },
      { kind: 'local', path: 'a.md' },
      { kind: 'local', path: 'p.png' },
      { kind: 'local', path: 'b.md' },
    ])
  })

  describe('going back and forward', () => {
    const at = (line: number) => ({ line })
    const setupTrip = () => {
      const kit = setup()
      const line = (n: number | null) => void kit.editor.line.mockReturnValue(n)
      const where = () => {
        const now = state()
        return [now.tag === 'empty' ? null : now.title, kit.intents.takePlace()]
      }
      return { ...kit, line, where }
    }

    it('returns to the documents and lines that were left', async () => {
      const { intents, line, where } = setupTrip()
      await intents.openLocal('a.md')
      line(12)
      await intents.openLocal('p.png')
      line(null) // a picture has no lines
      await intents.openRemote('doc1', 'Notes', 'viewer')
      line(3)
      expect(intents.places()).toEqual({ back: true, forward: false })
      await intents.back()
      expect(where()).toEqual(['p.png', null])
      line(null)
      expect(intents.places()).toEqual({ back: true, forward: true })
      await intents.back()
      expect(where()).toEqual(['a.md', at(12)])
      line(12)
      expect(intents.places()).toEqual({ back: false, forward: true })
      await intents.back()
      expect(where()).toEqual(['a.md', null])
      await intents.forward()
      line(null)
      await intents.forward()
      expect(where()).toEqual(['Notes', at(3)])
      expect(state()).toMatchObject({ role: 'viewer', ref: { docId: 'doc1' } })
    })

    it('returns from jumps within a document', async () => {
      const { intents, editor, line, where } = setupTrip()
      await intents.openLocal('a.md')
      line(5)
      await intents.openLocal('a.md', at(80)) // a search result
      line(80)
      intents.leavePlace() // for an anchor
      line(200)
      editor.reveal.mockClear()
      await intents.back()
      expect(editor.reveal).toHaveBeenLastCalledWith(at(80))
      line(80)
      await intents.back()
      expect(editor.reveal).toHaveBeenLastCalledWith(at(5))
      expect(where()).toEqual(['a.md', null])
      expect(editor.reveal).toHaveBeenCalledTimes(2)
    })

    it('goes to a place of the open document, to come back from', async () => {
      const { intents, editor, preview, line } = setupTrip()
      await intents.openLocal('a.md')
      line(5)
      intents.goTo({ line: 80, match: { col: 2, length: 3 } })
      expect(editor.reveal).toHaveBeenLastCalledWith({ line: 80, match: { col: 2, length: 3 } })
      line(80)
      await intents.back()
      expect(editor.reveal).toHaveBeenLastCalledWith(at(5))
      expect(preview.showLine).not.toHaveBeenCalled()
      expect(editor.placeCursor).not.toHaveBeenCalled()
    })

    it('leaves the source hidden for someone who only reads, but takes its cursor along', async () => {
      const { intents, editor, preview, line } = setupTrip()
      await intents.openLocal('a.md')
      editor.shows.mockReturnValue(false)
      line(5)
      intents.goTo(at(80))
      line(80)
      await intents.back()
      expect(preview.showLine.mock.calls).toEqual([[80], [5]])
      expect(editor.placeCursor.mock.calls).toEqual([[80], [5]])
      expect(editor.reveal).not.toHaveBeenCalled()
    })

    it('does not count opening what is open already', async () => {
      const { intents, line } = setupTrip()
      await intents.openLocal('a.md')
      line(5)
      await intents.openLocal('a.md')
      line(9)
      await intents.back()
      expect(state()).toMatchObject({ title: 'a.md' })
      await intents.openLocal('b.md')
      await intents.back()
      expect(intents.takePlace()).toEqual(at(9))
    })

    it('returns to a document that was closed', async () => {
      const { intents, line, where } = setupTrip()
      await intents.openLocal('a.md')
      line(7)
      await intents.close()
      expect(state()).toEqual({ tag: 'empty' })
      line(null)
      await intents.back()
      expect(where()).toEqual(['a.md', at(7)])
    })

    it('loses nothing when keys are pressed faster than documents open', async () => {
      const { intents, line, where } = setupTrip()
      line(4)
      for (const path of ['a.md', 'b.md', 'c.md', 'd.md']) await intents.openLocal(path)
      await Promise.all([intents.back(), intents.back(), intents.back()])
      expect(where()).toEqual(['a.md', at(4)])
      await Promise.all([intents.forward(), intents.forward()])
      expect(where()).toEqual(['c.md', at(4)])
      await intents.forward()
      expect(where()).toEqual(['d.md', at(4)])
      await Promise.all([intents.back(), intents.openLocal('e.md')])
      expect(where()).toEqual(['e.md', null])
      await intents.back()
      expect(where()).toEqual(['c.md', at(4)])
    })

    it('counts a document that is still opening when keys are pressed', async () => {
      let show = () => {}
      const kit = setup({
        repository: {
          openLocal: async (path) => {
            if (path === 'b.md' && slow) await new Promise<void>((done) => (show = done))
            return fakeLocal(path, '')
          },
        },
      })
      let slow = false
      for (const path of ['a.md', 'b.md', 'c.md', 'd.md']) await kit.intents.openLocal(path)
      await kit.intents.closeDocument({ kind: 'local', path: 'b.md' })
      slow = true
      const [first, second] = [kit.intents.back(), kit.intents.back()]
      await first
      expect(state()).toMatchObject({ tag: 'loading', title: 'b.md' })
      await kit.intents.forward()
      expect(state()).toMatchObject({ title: 'c.md' })
      show()
      await second
      expect(state()).toMatchObject({ title: 'c.md' })
      slow = false
      await kit.intents.back()
      expect(state()).toMatchObject({ title: 'b.md' })
    })

    it('goes on from a tab that is shown while another document is still opening', async () => {
      const slow = Promise.withResolvers<void>()
      let wait = false
      const { intents, editor } = setup({
        repository: {
          openLocal: async (path) => {
            if (wait) await slow.promise
            return fakeLocal(path, '')
          },
        },
      })
      for (const path of ['a.md', 'b.md', 'c.md']) await intents.openLocal(path)
      await intents.closeDocument({ kind: 'local', path: 'b.md' })
      wait = true
      const going = intents.back()
      expect(state()).toMatchObject({ tag: 'loading', title: 'b.md' })
      intents.activate(keyOf('a.md'))
      editor.line.mockReturnValue(30)
      intents.activate(keyOf('c.md'))
      await intents.back()
      expect(state()).toMatchObject({ title: 'a.md' })
      expect(intents.takePlace()).toEqual({ line: 30 })
      slow.resolve()
      await going
      expect(state()).toMatchObject({ title: 'a.md' })
    })

    it('still goes forward after opening what is open already', async () => {
      const { intents } = setupTrip()
      await intents.openRemote('doc1', 'Notes', 'viewer')
      await intents.openLocal('a.md')
      await intents.openLocal('b.md')
      await intents.back()
      await intents.openLocal('a.md')
      await intents.forward()
      expect(state()).toMatchObject({ title: 'b.md' })
      await intents.back()
      await intents.back()
      await intents.openRemote('doc1', 'Notes', 'viewer')
      await intents.forward()
      expect(state()).toMatchObject({ title: 'a.md' })
    })

    it('returns to the top of a document whose editor was never there', async () => {
      const { intents, line, where } = setupTrip()
      line(null)
      await intents.openLocal('a.md')
      await intents.openLocal('b.md')
      await intents.back()
      expect(where()).toEqual(['a.md', at(1)])
    })

    it('goes on from a document that does not open any more', async () => {
      let gone = false
      const kit = setup({
        repository: {
          openLocal: async (path) =>
            gone && path === 'b.md' ? Promise.reject(new Error('gone')) : fakeLocal(path, ''),
        },
      })
      for (const path of ['a.md', 'b.md', 'c.md']) await kit.intents.openLocal(path)
      await kit.intents.closeDocument({ kind: 'local', path: 'b.md' })
      gone = true
      await kit.intents.back()
      expect(state()).toMatchObject({ tag: 'failed', title: 'b.md' })
      await kit.intents.back()
      expect(state()).toMatchObject({ tag: 'local', title: 'a.md' })
      await kit.intents.forward()
      expect(state()).toMatchObject({ tag: 'local', title: 'c.md' })
    })

    it('follows files that are renamed, open or not', async () => {
      const { intents, line, where } = setupTrip()
      line(4)
      for (const path of ['a.md', 'b.md', 'c.md']) await intents.openLocal(path)
      intents.renamed('a.md', 'x.md')
      await intents.whileMoving('c.md', 'y.md', async () => intents.renamed('c.md', 'y.md'))
      expect(where()).toEqual(['y.md', at(4)])
      expect(intents.recentlyOpened().map((ref) => ref.kind === 'local' && ref.path)).toEqual([
        'y.md',
        'b.md',
        'x.md',
      ])
      await intents.back()
      expect(where()).toEqual(['b.md', at(4)])
      await intents.back()
      expect(where()).toEqual(['x.md', at(4)])
    })

    it('stays with the new file after saving under another name', async () => {
      const session = fakeLocal('b.md', 'x')
      session.saveAs.mockResolvedValue({ path: 'c.md', project: { name: 'n', tree: [] } })
      const { intents } = setup({
        repository: {
          openLocal: async (path) => (path === 'b.md' ? session : fakeLocal(path, 'x')),
        },
      })
      await intents.openLocal('a.md')
      await intents.openLocal('b.md')
      await intents.saveAs(() => {})
      expect(state()).toMatchObject({ title: 'c.md' })
      await intents.back()
      expect(state()).toMatchObject({ title: 'a.md' })
    })

    it('forgets the files of a project that is left, but not the shared documents', async () => {
      const { intents } = setupTrip()
      await intents.openLocal('a.md')
      await intents.openRemote('doc1', 'Notes', 'editor')
      await intents.openLocal('b.md')
      await intents.leaveProject()
      expect(tabs()).toEqual(['[Notes]'])
      expect(state()).toMatchObject({ tag: 'connecting', title: 'Notes' })
      expect(intents.recentlyOpened()).toEqual([{ kind: 'remote', docId: 'doc1' }])
      await intents.close()
      await intents.back()
      expect(state()).toMatchObject({ title: 'Notes' })
      await intents.back()
      expect(state()).toMatchObject({ title: 'Notes' })
    })
  })

  describe('while the open file gets another path', () => {
    const paths: string[] = []
    const setupMove = () => {
      paths.length = 0
      return setup({
        repository: {
          openLocal: async (path) => {
            paths.push(path)
            return fakeLocal(path, '# disk')
          },
        },
      })
    }

    it('it is closed, and then goes on there at the same line', async () => {
      const { intents } = setupMove()
      await intents.openLocal('a.md')
      const move = async () => expect(state()).toMatchObject({ tag: 'loading', title: 'a.md' })
      await intents.whileMoving('a.md', 'b.md', move)
      expect(tabs()).toEqual(['[b.md]'])
      expect(state()).toMatchObject({ tag: 'local', title: 'b.md' })
      expect(intents.takePlace()).toEqual({ line: 7 })
    })

    it('it comes back if that fails, which the caller hears', async () => {
      const { intents, editor } = setupMove()
      await intents.openLocal('a.md')
      editor.line.mockReturnValueOnce(null)
      const move = async () => Promise.reject(new Error('exists'))
      await expect(intents.whileMoving('a.md', 'b.md', move)).rejects.toThrow('exists')
      expect(state()).toMatchObject({ tag: 'local', title: 'a.md' })
      expect(intents.takePlace()).toBeNull()
    })

    it.each([true, false])('it goes on behind one opened meanwhile (%s)', async (works) => {
      const { intents } = setupMove()
      await intents.openLocal('a.md')
      const moved = intents.whileMoving('a.md', 'b.md', async () => {
        await intents.openLocal('c.md')
        if (!works) throw new Error('exists')
      })
      await (works ? moved : expect(moved).rejects.toThrow('exists'))
      expect(tabs()).toEqual([works ? 'b.md' : 'a.md', '[c.md]'])
      expect(paths).toEqual(['a.md', 'c.md', works ? 'b.md' : 'a.md'])
    })

    it('it stays away if its tab was closed meanwhile', async () => {
      const { intents } = setupMove()
      await intents.openLocal('a.md')
      await intents.whileMoving('a.md', 'b.md', () => intents.close())
      expect(tabs()).toEqual([])
      expect(paths).toEqual(['a.md'])
    })

    it('a file that is not open is only moved', async () => {
      const { intents } = setupMove()
      await intents.openLocal('a.md')
      const before = state()
      const move = vi.fn(async () => {})
      await intents.whileMoving('x.md', 'y.md', move)
      expect(move).toHaveBeenCalledOnce()
      expect(state()).toBe(before)
    })

    it('a tab in the background goes on where its cursor was, without coming to the front', async () => {
      const { intents, editor } = setupMove()
      await intents.openLocal('a.md')
      editor.line.mockReturnValue(12)
      await intents.openLocal('c.md')
      editor.line.mockReturnValue(1)
      await intents.whileMoving('a.md', 'b.md', async () => {})
      expect(tabs()).toEqual(['b.md', '[c.md]'])
      expect(intents.takePlace(keyOf('b.md'))).toEqual({ line: 12 })
    })
  })

  describe('reverting', () => {
    it('goes back to the file on disk, on the line the cursor is on', async () => {
      const session = fakeLocal('a.md', 'one')
      const { intents, editor } = setup({ repository: { openLocal: async () => session } })
      await intents.openLocal('a.md')
      session.type(' two')
      session.setDisk('three')
      await intents.fileChangedOnDisk('a.md')
      expect(state()).toMatchObject({ dirty: true, diskChanged: true })
      await intents.revert()
      expect(session.revert).toHaveBeenCalledExactlyOnceWith('three')
      expect(session.text()).toBe('three')
      expect(editor.keepLine).toHaveBeenCalledOnce()
      expect(state()).toMatchObject({ dirty: false, diskChanged: false, error: null })
    })

    it('leaves the text alone when the file can’t be read, or is closed meanwhile', async () => {
      const session = fakeLocal('a.md', 'one')
      const readDisk = vi.spyOn(session, 'readDisk').mockRejectedValueOnce(new Error('gone'))
      const { intents } = setup({
        repository: {
          openLocal: async (path) => (path === 'a.md' ? session : fakeLocal(path, '')),
        },
      })
      await intents.revert()
      await intents.openLocal('a.md')
      session.type(' two')
      await intents.revert()
      expect(session.text()).toBe('one two')
      expect(state()).toMatchObject({ dirty: true, error: 'Not reverted: gone' })

      for (const settle of ['resolve', 'reject'] as const) {
        const disk = Promise.withResolvers<string>()
        readDisk.mockReturnValueOnce(disk.promise)
        await intents.openLocal('a.md')
        const reverting = intents.revert()
        await intents.close()
        disk[settle]('one')
        await reverting
        expect(session.revert).not.toHaveBeenCalled()
        expect(state()).toEqual({ tag: 'empty' })
      }
    })

    it('does nothing to shared documents', async () => {
      const { intents } = setup()
      await intents.openRemote('doc1', 'Notes', 'editor')
      await intents.revert()
      expect(state()).toMatchObject({ tag: 'connecting' })
    })
  })

  describe('saving elsewhere', () => {
    const project = { name: 'notes', tree: [] }
    const opening = (saved: OpenedFile | null) => {
      const session = fakeLocal('a.md', 'one')
      session.saveAs.mockResolvedValue(saved)
      const copies: ReturnType<typeof fakeLocal>[] = []
      const kit = setup({
        repository: {
          openLocal: async (path) => {
            if (path === 'a.md') return session
            copies.push(fakeLocal(path, 'one two'))
            return copies.at(-1)!
          },
        },
      })
      return { ...kit, session, copies }
    }

    it('goes on with the new file at the same line, after the project has moved to it', async () => {
      const { intents, session, copies } = opening({ path: 'b.md', project })
      await intents.openLocal('a.md')
      session.type(' two')
      const moved = vi.fn(() => expect(state()).toMatchObject({ title: 'a.md' }))
      await intents.saveAs(moved)
      expect(moved).toHaveBeenCalledExactlyOnceWith(project)
      expect(state()).toMatchObject({ title: 'b.md', dirty: false, saving: false })
      expect(session.close).toHaveBeenCalledOnce()
      expect(intents.takePlace()).toEqual({ line: 7 })
      expect(copies[0]!.text()).toBe('one two')
    })

    it('takes along what was typed while the dialog was open', async () => {
      const { intents, session, copies } = opening(null)
      session.saveAs.mockImplementationOnce(async () => {
        session.type(' more')
        return { path: 'b.md', project }
      })
      await intents.openLocal('a.md')
      await intents.saveAs(() => {})
      expect(copies[0]!.text()).toBe('one more')
      expect(state()).toMatchObject({ title: 'b.md', dirty: true })
    })

    it('is a normal save if the same file is picked', async () => {
      const { intents, session } = opening({ path: 'a.md', project })
      await intents.openLocal('a.md')
      session.type(' two')
      const moved = vi.fn()
      await intents.saveAs(moved)
      expect(session.save).toHaveBeenCalledOnce()
      expect(state()).toMatchObject({ title: 'a.md', dirty: false })
      expect(moved).not.toHaveBeenCalled()
    })

    it('leaves everything as it was if cancelled, and says why it failed', async () => {
      const { intents, session } = opening(null)
      await intents.openLocal('a.md')
      session.type(' two')
      session.setDisk('other')
      await intents.fileChangedOnDisk('a.md')
      const before = state()
      await intents.saveAs(() => {})
      expect(state()).toEqual(before)
      session.saveAs.mockRejectedValueOnce(new Error('outside'))
      await intents.saveAs(() => {})
      expect(state()).toEqual({ ...before, error: 'Not saved: outside' })
    })

    it('goes on behind a document that was opened meanwhile, and leaves that alone', async () => {
      const { intents, session, copies } = opening(null)
      const saved = Promise.withResolvers<OpenedFile>()
      session.saveAs.mockReturnValueOnce(saved.promise)
      await intents.openLocal('a.md')
      const saving = intents.saveAs(() => {})
      await intents.openLocal('c.md')
      copies[0]!.type(' three')
      const before = state()
      saved.resolve({ path: 'b.md', project })
      await saving
      expect(state()).toEqual(before)
      expect(tabs()).toEqual(['b.md', '[c.md]'])
      expect(copies).toHaveLength(2)
    })

    it('leaves the tab closed if it was closed meanwhile', async () => {
      const { intents, session, copies } = opening(null)
      const saved = Promise.withResolvers<OpenedFile>()
      session.saveAs.mockReturnValueOnce(saved.promise)
      await intents.openLocal('a.md')
      const saving = intents.saveAs(() => {})
      await intents.close()
      saved.resolve({ path: 'b.md', project })
      await saving
      expect(tabs()).toEqual([])
      expect(copies).toHaveLength(0)
    })

    it('replaces a file that is open in another tab, along with its edits', async () => {
      const { intents, copies } = opening({ path: 'b.md', project })
      await intents.openLocal('b.md')
      copies[0]!.type(' edited')
      await intents.openLocal('c.md')
      await intents.openLocal('a.md')
      expect(tabs()).toEqual(['b.md', 'c.md', '[a.md]'])
      await intents.saveAs(() => {})
      expect(tabs()).toEqual(['c.md', '[b.md]'])
      expect(copies[0]!.close).toHaveBeenCalledOnce()
      expect(copies[0]!.saveUnchanged).not.toHaveBeenCalled()
      expect(state()).toMatchObject({ dirty: false })
    })

    it('does not put the text into another file that is opened over the new one', async () => {
      const { intents, session, copies } = opening(null)
      session.saveAs.mockImplementationOnce(async () => {
        session.type(' more')
        return { path: 'b.md', project }
      })
      await intents.openLocal('a.md')
      let other = Promise.resolve()
      await intents.saveAs(() => queueMicrotask(() => (other = intents.openLocal('c.md'))))
      await other
      expect(state()).toMatchObject({ title: 'c.md', dirty: false })
      expect(tabs()).toEqual(['b.md', '[c.md]'])
      expect(copies.map((copy) => copy.text()).sort()).toEqual(['one more', 'one two'])
      expect(intents.unsavedTexts()).toEqual([{ path: 'b.md', content: 'one more' }])
    })

    it('does not put the text into another file, should the new one not open', async () => {
      const session = fakeLocal('a.md', 'one')
      const { intents } = setup({
        repository: {
          openLocal: async (path) =>
            path === 'a.md' ? session : Promise.reject(new Error('unplugged')),
        },
      })
      session.saveAs.mockImplementationOnce(async () => {
        session.type(' more')
        return { path: 'b.md', project }
      })
      await intents.openLocal('a.md')
      await intents.saveAs(() => {})
      expect(state()).toMatchObject({ tag: 'failed', title: 'b.md', reason: 'unplugged' })
    })

    it('needs a local document', async () => {
      const { intents } = opening(null)
      const moved = vi.fn()
      await intents.saveAs(moved)
      await intents.openRemote('doc1', 'Notes', 'editor')
      await intents.saveAs(moved)
      expect(moved).not.toHaveBeenCalled()
    })
  })

  it('gives the search what is on screen but not saved', async () => {
    const session = fakeLocal('a.md', 'one')
    const { intents } = setup({ repository: { openLocal: async () => session } })
    expect(intents.unsavedTexts()).toEqual([])
    await intents.openLocal('a.md')
    expect(intents.unsavedTexts()).toEqual([])
    session.type(' two')
    expect(intents.unsavedTexts()).toEqual([{ path: 'a.md', content: 'one two' }])
    await intents.openRemote('doc1', 'Notes', 'editor')
    expect(intents.unsavedTexts()).toEqual([{ path: 'a.md', content: 'one two' }])
    await intents.closeDocument({ kind: 'local', path: 'a.md' })
    expect(intents.unsavedTexts()).toEqual([])
  })

  it('writes the draft on request', async () => {
    const session = fakeLocal('a.md', 'one')
    const { intents } = setup({ repository: { openLocal: async () => session } })
    await intents.flush()
    await intents.openLocal('a.md')
    await intents.flush()
    expect(session.flush).toHaveBeenCalledOnce()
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

  it('shows the last of two overlapping opens', async () => {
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
    expect(tabs()).toEqual(['a.md', '[b.md]'])
    expect(first.close).not.toHaveBeenCalled()
  })
})

describe('tabs', () => {
  /** Files with a session each, to find by path. */
  const setupTabs = (options: SetupOptions = {}) => {
    const sessions = new Map<string, ReturnType<typeof fakeLocal>>()
    const shared = new Map<string, ReturnType<typeof fakeRemote>>()
    const openLocal = vi.fn(async (path: string) => {
      if (path === 'bad.md') throw new Error('no')
      const session = fakeLocal(path, `# ${path}`)
      sessions.set(path, session)
      return session
    })
    const kit = setup({
      ...options,
      repository: {
        openLocal,
        openRemote: async (docId) => {
          const session = fakeRemote(docId, 'shared')
          shared.set(docId, session)
          return session
        },
      },
    })
    return { ...kit, sessions, shared, openLocal }
  }

  it('open next to the shown one, and are shown again rather than opened twice', async () => {
    const { intents, sessions, openLocal, preview } = setupTabs()
    for (const path of ['a.md', 'b.md', 'c.md']) await intents.openLocal(path)
    expect(tabs()).toEqual(['a.md', 'b.md', '[c.md]'])
    const b = sessions.get('b.md')!
    preview.opened.mockClear()
    await intents.openLocal('b.md')
    expect(tabs()).toEqual(['a.md', '[b.md]', 'c.md'])
    expect(preview.opened).toHaveBeenCalledExactlyOnceWith('markdown', '# b.md', 1)
    expect(intents.binding()).toBe(b.binding)
    await intents.openLocal('d.md')
    expect(tabs()).toEqual(['a.md', 'b.md', '[d.md]', 'c.md'])
    expect(openLocal).toHaveBeenCalledTimes(4)
    expect([...sessions.values()].some(({ close }) => close.mock.calls.length > 0)).toBe(false)
  })

  it('tell the view what it needs to show them', async () => {
    const { intents, sessions } = setupTabs()
    await intents.openLocal('docs/a.json')
    await intents.openLocal('p.png')
    await intents.openRemote('d1', 'Notes', 'viewer')
    const now = () => useTabs.getState().state
    expect(now()).toEqual({
      tag: 'open',
      active: keyOf('Notes'),
      tabs: [
        {
          ...{ key: keyOf('a.json'), title: 'a.json', kind: 'text', dirty: false },
          ...{ ref: { kind: 'local', path: 'docs/a.json' }, session: expect.any(Number) },
          readOnly: false,
        },
        {
          ...{ key: keyOf('p.png'), title: 'p.png', kind: null, dirty: false, session: null },
          ...{ ref: { kind: 'local', path: 'p.png' }, readOnly: false },
        },
        {
          ...{ key: keyOf('Notes'), title: 'Notes', kind: 'markdown', dirty: false },
          ...{ ref: { kind: 'remote', docId: 'd1' }, session: expect.any(Number) },
          readOnly: true,
        },
      ],
    })
    sessions.get('docs/a.json')!.type('!')
    const before = now()
    expect(before).toMatchObject({ tabs: [{ dirty: true }, {}, {}] })
    sessions.get('docs/a.json')!.type('!')
    expect(now()).toBe(before)
  })

  it('go on by themselves in the background', async () => {
    const { intents, sessions, shared, preview } = setupTabs()
    await intents.openRemote('d1', 'Notes', 'editor')
    await intents.openLocal('a.md')
    await intents.openLocal('b.md')
    preview.textChanged.mockClear()
    const before = state()
    shared.get('d1')!.synced.emit()
    shared.get('d1')!.type('!')
    const a = sessions.get('a.md')!
    a.type('!')
    a.setDisk('other')
    await intents.fileChangedOnDisk('a.md')
    expect(state()).toBe(before)
    expect(preview.textChanged).not.toHaveBeenCalled()
    preview.opened.mockClear()
    intents.activate(keyOf('Notes'))
    expect(state()).toMatchObject({ tag: 'synced', title: 'Notes' })
    expect(preview.opened).toHaveBeenLastCalledWith('markdown', 'shared!', 1)
    intents.activate(keyOf('a.md'))
    expect(state()).toMatchObject({ tag: 'local', dirty: true, diskChanged: true })
  })

  it('come back where the reader was', async () => {
    const { intents, preview } = setupTabs()
    await intents.openLocal('a.md')
    preview.line.mockReturnValue(42.5)
    await intents.openLocal('b.md')
    preview.line.mockReturnValue(3)
    await intents.openLocal('p.png')
    preview.line.mockReturnValue(1)
    intents.activate(keyOf('a.md'))
    expect(preview.opened).toHaveBeenLastCalledWith('markdown', '# a.md', 42.5)
    intents.activate(keyOf('b.md'))
    expect(preview.opened).toHaveBeenLastCalledWith('markdown', '# b.md', 3)
  })

  it('are places to go back to, whichever way they are shown', async () => {
    const { intents, editor } = setupTabs()
    await intents.openLocal('a.md')
    editor.line.mockReturnValue(5)
    await intents.openLocal('b.md')
    editor.line.mockReturnValue(9)
    intents.activate(keyOf('a.md'))
    expect(editor.detach).toHaveBeenCalled()
    await intents.back()
    expect(state()).toMatchObject({ title: 'b.md' })
    expect(intents.takePlace()).toEqual({ line: 9 })
    expect(intents.recentlyOpened()).toMatchObject([{ path: 'b.md' }, { path: 'a.md' }])
  })

  it('remember the line of an editor that is not there yet', async () => {
    const { intents, editor } = setupTabs()
    await intents.openLocal('a.md')
    editor.line.mockReturnValue(5)
    await intents.openLocal('b.md')
    editor.line.mockReturnValue(null) // the views follow later
    intents.activate(keyOf('a.md'))
    intents.activate(keyOf('b.md'))
    await intents.back()
    expect(state()).toMatchObject({ title: 'a.md' })
    expect(intents.takePlace()).toEqual({ line: 5 })
  })

  it('are gone through in a circle', async () => {
    const { intents } = setupTabs()
    intents.cycle(1)
    for (const path of ['a.md', 'b.md', 'c.md']) await intents.openLocal(path)
    intents.cycle(1)
    expect(tabs()).toEqual(['[a.md]', 'b.md', 'c.md'])
    intents.cycle(-1)
    expect(tabs()).toEqual(['a.md', 'b.md', '[c.md]'])
    intents.cycle(-1)
    expect(tabs()).toEqual(['a.md', '[b.md]', 'c.md'])
  })

  it('leave the shown place to their neighbour when they are closed', async () => {
    const { intents, sessions } = setupTabs()
    for (const path of ['a.md', 'b.md', 'c.md']) await intents.openLocal(path)
    intents.activate(keyOf('b.md'))
    await intents.close()
    expect(tabs()).toEqual(['a.md', '[c.md]'])
    expect(sessions.get('b.md')!.close).toHaveBeenCalledOnce()
    await intents.close()
    expect(tabs()).toEqual(['[a.md]'])
    await intents.closeTab(keyOf('a.md'))
    await intents.closeTab(99)
    expect(tabs()).toEqual([])
    expect(state()).toEqual({ tag: 'empty' })
  })

  it('close in the background without anything else changing', async () => {
    const { intents, sessions, preview } = setupTabs()
    await intents.openLocal('a.md')
    await intents.openLocal('b.md')
    const before = state()
    preview.opened.mockClear()
    await intents.closeTab(keyOf('a.md'))
    expect(tabs()).toEqual(['[b.md]'])
    expect(sessions.get('a.md')!.close).toHaveBeenCalledOnce()
    expect(state()).toBe(before)
    expect(preview.opened).not.toHaveBeenCalled()
    expect(intents.places().back).toBe(true) // to a.md, which opens again
  })

  it('close by the document they hold', async () => {
    const { intents } = setupTabs()
    await intents.openLocal('a.md')
    await intents.openRemote('d1', 'Notes', 'owner')
    expect(await intents.closeDocument({ kind: 'local', path: 'x.md' })).toBe(false)
    expect(await intents.closeDocument({ kind: 'local', path: 'a.md' })).toBe(true)
    expect(tabs()).toEqual(['[Notes]'])
    await intents.openLocal('b.md')
    await intents.closeShared()
    expect(tabs()).toEqual(['[b.md]'])
  })

  it('all close at once with the window, which waits for nothing', async () => {
    const { intents, sessions, shared } = setupTabs({ autoSave: 'delay' })
    await intents.openRemote('d1', 'Notes', 'owner')
    await intents.openLocal('a.md')
    await intents.openLocal('b.md')
    for (const session of sessions.values()) session.type('!')
    void intents.closeAll()
    for (const { close } of [...sessions.values(), ...shared.values()]) {
      expect(close).toHaveBeenCalledOnce()
    }
    for (const { saveUnchanged } of sessions.values()) expect(saveUnchanged).toHaveBeenCalledOnce()
    expect(tabs()).toEqual([])
  })

  it('of files can be remembered and opened again, as they were', async () => {
    const { intents } = setupTabs()
    expect(intents.openFiles()).toEqual({ paths: [], shown: null })
    for (const path of ['a.md', 'docs/b.md', 'p.png']) await intents.openLocal(path)
    intents.activate(keyOf('b.md'))
    const files = { paths: ['a.md', 'docs/b.md', 'p.png'], shown: 'docs/b.md' }
    expect(intents.openFiles()).toEqual(files)
    await intents.openRemote('d1', 'Notes', 'editor') // those come back with the account, if at all
    expect(intents.openFiles()).toEqual(files)

    useTabs.setState(useTabs.getInitialState(), true)
    useDocument.setState(useDocument.getInitialState(), true)
    const next = setupTabs()
    const opening = next.intents.reopen(files)
    expect(tabs()).toEqual(['a.md', '[b.md]', 'p.png'])
    expect(state()).toMatchObject({ tag: 'loading', title: 'b.md' })
    await opening
    expect(useTabs.getState().state).toMatchObject({
      tabs: [{ kind: 'markdown' }, { kind: 'markdown' }, { kind: null }],
    })
    expect(state()).toMatchObject({ tag: 'local', title: 'b.md' })
    expect(next.preview.fileOpened).not.toHaveBeenCalled()
    expect(next.intents.places()).toEqual({ back: false, forward: false })
  })

  it('open again with the last one if the shown one is gone, and with none if all are', async () => {
    const { intents } = setupTabs()
    await intents.reopen({ paths: [], shown: 'gone.md' })
    expect(tabs()).toEqual([])
    await intents.reopen({ paths: ['a.md', 'b.md'], shown: 'gone.md' })
    expect(tabs()).toEqual(['a.md', '[b.md]'])
  })

  it('that did not open are tried again when their file is opened again', async () => {
    const { intents, openLocal, preview } = setupTabs()
    await intents.openLocal('a.md')
    await intents.openLocal('bad.md')
    expect(state()).toMatchObject({ tag: 'failed', title: 'bad.md' })
    expect(preview.clear).toHaveBeenCalled()
    await intents.openLocal('a.md')
    openLocal.mockImplementationOnce(async (path) => fakeLocal(path, 'better'))
    await intents.openLocal('bad.md')
    expect(tabs()).toEqual(['a.md', '[bad.md]'])
    expect(state()).toMatchObject({ tag: 'local' })
  })

  it('that are closed while they load stay closed', async () => {
    const { intents, openLocal } = setupTabs()
    const late = fakeLocal('a.md', 'x')
    const answer = Promise.withResolvers<typeof late>()
    openLocal.mockReturnValueOnce(answer.promise)
    const opening = intents.openLocal('a.md')
    await intents.close()
    answer.resolve(late)
    await opening
    expect(late.close).toHaveBeenCalledOnce()
    expect(tabs()).toEqual([])
  })

  it('open again only when what they kept is written', async () => {
    const { intents, sessions, openLocal } = setupTabs()
    await intents.openLocal('a.md')
    const written = Promise.withResolvers<void>()
    sessions.get('a.md')!.close.mockReturnValueOnce(written.promise)
    void intents.close()
    const again = intents.openLocal('a.md')
    await intents.openLocal('b.md')
    expect(openLocal.mock.calls.map(([path]) => path)).toEqual(['a.md', 'b.md'])
    written.resolve()
    await again
    expect(openLocal.mock.calls.map(([path]) => path)).toEqual(['a.md', 'b.md', 'a.md'])
    expect(tabs()).toEqual(['a.md', '[b.md]'])
  })

  describe('and saving', () => {
    it('is about the shown one when asked for', async () => {
      const { intents, sessions } = setupTabs()
      await intents.openLocal('a.md')
      sessions.get('a.md')!.type('!')
      await intents.openLocal('b.md')
      sessions.get('b.md')!.type('!')
      await intents.save()
      expect(sessions.get('a.md')!.save).not.toHaveBeenCalled()
      expect(sessions.get('b.md')!.save).toHaveBeenCalledOnce()
      expect(intents.unsavedTexts()).toEqual([{ path: 'a.md', content: '# a.md!' }])
    })

    it('without being asked has a clock for each', async () => {
      const { intents, sessions, pending, flush } = setupTabs({ autoSave: 'delay' })
      await intents.openLocal('a.md')
      await intents.openLocal('b.md')
      for (const session of sessions.values()) session.type('!')
      expect(pending).toHaveLength(2)
      await flush()
      for (const session of sessions.values()) expect(session.onDisk()).toMatch(/!$/)
      expect(useTabs.getState().state).toMatchObject({ tabs: [{ dirty: false }, { dirty: false }] })
    })

    it.each(['delay', 'blur'] as const)('%s: happens when a tab is left', async (autoSave) => {
      const { intents, sessions } = setupTabs({ autoSave })
      await intents.openLocal('a.md')
      sessions.get('a.md')!.type('!')
      await intents.openLocal('b.md')
      await vi.waitFor(() => expect(sessions.get('a.md')!.onDisk()).toBe('# a.md!'))
    })

    it('blur: is about the editor the focus left', async () => {
      const { intents, sessions } = setupTabs({ autoSave: 'blur' })
      await intents.openLocal('a.md')
      await intents.openLocal('b.md')
      for (const session of sessions.values()) session.type('!')
      await intents.focusLeft(keyOf('a.md'))
      expect(sessions.get('a.md')!.saveUnchanged).toHaveBeenCalledOnce()
      expect(sessions.get('b.md')!.saveUnchanged).not.toHaveBeenCalled()
      await intents.focusLeft() // the window
      expect(sessions.get('b.md')!.saveUnchanged).toHaveBeenCalledOnce()
    })

    it('writes every draft on request', async () => {
      const { intents, sessions } = setupTabs()
      await intents.openLocal('a.md')
      await intents.openLocal('b.md')
      await intents.flush()
      for (const session of sessions.values()) expect(session.flush).toHaveBeenCalledOnce()
    })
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
    await intents.openRemote('d1', 'Doc', 'owner', { text: '# from file', name: null })
    expect(session.text()).toBe('')
    session.synced.emit()
    expect(session.text()).toBe('# from file')
    expect(state()).toMatchObject({ kind: 'markdown' })
    session.replaceText('edited')
    session.synced.emit()
    expect(session.text()).toBe('edited')
  })

  it('does not seed a document that turned out to have content', async () => {
    const session = fakeRemote('d1', 'existing')
    const { intents } = setup({ repository: { openRemote: async () => session } })
    await intents.openRemote('d1', 'Doc', 'owner', { text: 'seed', name: 'a.json' })
    session.synced.emit()
    expect(session.text()).toBe('existing')
    expect(state()).toMatchObject({ kind: 'markdown' })
  })

  it('is Markdown whatever its title looks like, unless it was made of another file', async () => {
    const session = fakeRemote('d1')
    const { intents, preview } = setup({ repository: { openRemote: async () => session } })
    await intents.openRemote('d1', 'Node.js', 'owner', { text: '<svg/>', name: 'logo.svg' })
    expect(state()).toMatchObject({ tag: 'connecting', kind: 'markdown' })
    expect(preview.opened).toHaveBeenLastCalledWith('markdown', '', 1)
    session.synced.emit()
    expect(state()).toMatchObject({ tag: 'synced', kind: 'svg' })
    expect(preview.opened).toHaveBeenLastCalledWith('svg', '<svg/>', 1)
    expect(useTabs.getState().state).toMatchObject({ tabs: [{ kind: 'svg' }] })
  })

  it.each([
    ['main.py', 'text'],
    ['letter.rtf', 'rtf'],
    ['README', 'text'],
    ['of a kind yet to come.xyz', 'text'],
    ['photo.png', 'text'],
  ])('made of %s is %s to those who open it, too', async (name, kind) => {
    const session = fakeRemote('d1')
    session.fill({ text: 'x', name })
    const { intents, preview } = setup({ repository: { openRemote: async () => session } })
    await intents.openRemote('d1', 'Doc', 'viewer')
    expect(state()).toMatchObject({ tag: 'connecting', kind })
    expect(preview.opened).toHaveBeenCalledExactlyOnceWith(kind, 'x', 1)
  })

  it('learns in the background what it was made of', async () => {
    const session = fakeRemote('d1')
    const { intents, preview } = setup({ repository: { openRemote: async () => session } })
    await intents.openRemote('d1', 'Doc', 'viewer')
    await intents.openLocal('a.md')
    preview.opened.mockClear()
    session.fill({ text: '{}', name: 'a.json' })
    expect(preview.opened).not.toHaveBeenCalled()
    intents.activate(keyOf('Doc'))
    expect(preview.opened).toHaveBeenCalledExactlyOnceWith('text', '{}', 1)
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
