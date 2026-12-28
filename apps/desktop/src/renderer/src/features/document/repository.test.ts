// @vitest-environment jsdom
import type { CoWriteApi, DocRef } from '@co-write/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { createDocumentRepository } from './repository'

/** A server that is not there: what these tests are about happens in the document itself. */
vi.mock('y-websocket', () => ({
  WebsocketProvider: class {
    on = vi.fn()
    off = vi.fn()
    destroy = vi.fn()
  },
}))

const user = { name: 'ana', color: '#FFB0CB' }

let files: Map<string, string>
let states: Map<string, Uint8Array>
const saveFileAs = vi.fn<CoWriteApi['saveFileAs']>()
const key = (ref: DocRef) => (ref.kind === 'local' ? `l:${ref.path}` : `r:${ref.docId}`)

beforeEach(() => {
  vi.useFakeTimers()
  files = new Map([['a.md', '# disk']])
  states = new Map()
  const api: Partial<CoWriteApi> = {
    readFile: async (path) => files.get(path) ?? Promise.reject(new Error('ENOENT')),
    saveFile: async (path, content, base) => {
      if (base !== null && files.get(path) !== base) return false
      files.set(path, content)
      return true
    },
    saveFileAs,
    loadDocState: async (ref) => states.get(key(ref)) ?? null,
    storeDocState: async (ref, state) => void states.set(key(ref), state),
  }
  Object.assign(window, { api })
})

afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(window, 'api')
})

const repository = createDocumentRepository(() => 'http://localhost:8080')

describe('local sessions', () => {
  it('starts from the file on disk', async () => {
    const session = await repository.openLocal('a.md', user)
    expect(session.text()).toBe('# disk')
    expect(session.baseText()).toBe('# disk')
    await session.close()
  })

  it('keeps unsaved edits across restarts', async () => {
    const first = await repository.openLocal('a.md', user)
    first.binding.ytext.insert(first.binding.ytext.length, ' draft')
    await first.close() // flushes the persisted state

    const second = await repository.openLocal('a.md', user)
    expect(second.text()).toBe('# disk draft')
    expect(second.baseText()).toBe('# disk')
    await second.close()
  })

  it('drops a saved draft when the file changed on disk since', async () => {
    const first = await repository.openLocal('a.md', user)
    first.binding.ytext.insert(0, 'draft ')
    await first.close()
    files.set('a.md', 'edited elsewhere')

    const second = await repository.openLocal('a.md', user)
    expect(second.text()).toBe('edited elsewhere')
    await second.close()
  })

  it('saves to disk and moves the base', async () => {
    const session = await repository.openLocal('a.md', user)
    session.binding.ytext.insert(0, '> ')
    await session.save()
    expect(files.get('a.md')).toBe('> # disk')
    expect(session.baseText()).toBe('> # disk')
    await session.close()
  })

  it('saves only over the text it knows when nobody asked it to', async () => {
    const session = await repository.openLocal('a.md', user)
    session.binding.ytext.insert(0, '> ')
    expect(await session.saveUnchanged()).toBe(true)
    expect([files.get('a.md'), session.baseText()]).toEqual(['> # disk', '> # disk'])
    session.binding.ytext.insert(0, '> ')
    files.set('a.md', 'edited elsewhere')
    expect(await session.saveUnchanged()).toBe(false)
    expect([files.get('a.md'), session.baseText()]).toEqual(['edited elsewhere', '> # disk'])
    await session.save()
    expect(files.get('a.md')).toBe('> > # disk')
    await session.close()
  })

  it('can be closed while it saves', async () => {
    const first = await repository.openLocal('a.md', user)
    first.binding.ytext.insert(0, '> ')
    await Promise.all([first.saveUnchanged(), first.close()])
    const second = await repository.openLocal('a.md', user)
    expect([second.text(), second.baseText()]).toEqual(['> # disk', '> # disk'])
    await second.close()
  })

  it('hands its text over to be saved elsewhere, with the draft written before', async () => {
    const session = await repository.openLocal('a.md', user)
    session.binding.ytext.insert(6, ' draft')
    const copy = { path: 'b.md', project: { name: 'x', tree: [] } }
    let written = 0
    saveFileAs.mockImplementationOnce(async () => {
      written = states.size
      return copy
    })
    expect(await session.saveAs()).toBe(copy)
    expect(saveFileAs).toHaveBeenCalledExactlyOnceWith('a.md', '# disk draft')
    expect(written).toBe(1)
    expect(files.get('a.md')).toBe('# disk')
    states.clear()
    await session.close() // nothing is left to write: the draft is dropped with the original
    expect(states.size).toBe(0)
  })

  it('reverts to the text on disk, which can be undone', async () => {
    const session = await repository.openLocal('a.md', user)
    const { ytext, undoManager } = session.binding
    undoManager.addTrackedOrigin('typing')
    const type = (text: string) =>
      ytext.doc!.transact(() => ytext.insert(ytext.length, text), 'typing')
    type(' draft')
    session.revert('# newer')
    expect([session.text(), session.baseText()]).toEqual(['# newer', '# newer'])
    type('!')
    undoManager.undo()
    expect(session.text()).toBe('# newer')
    undoManager.undo()
    expect([session.text(), session.baseText()]).toEqual(['# disk draft', '# newer'])
    undoManager.undo()
    expect(session.text()).toBe('# disk')
    await session.close()
  })

  describe('of a file with Windows line endings', () => {
    const windows = '# one\r\ntwo\r\n'
    beforeEach(() => void files.set('a.md', windows))

    it('has plain ones for the editor, and is not changed by that', async () => {
      const session = await repository.openLocal('a.md', user)
      expect(session.text()).toBe('# one\ntwo\n')
      expect(session.isDirty()).toBe(false)
      expect(session.baseText()).toBe(windows)
      await session.close()
    })

    it('saves with those of the file', async () => {
      const session = await repository.openLocal('a.md', user)
      session.binding.ytext.insert(6, 'and ')
      expect(session.isDirty()).toBe(true)
      expect(await session.saveUnchanged()).toBe(true)
      expect(files.get('a.md')).toBe('# one\r\nand two\r\n')
      expect(session.isDirty()).toBe(false)
      session.binding.ytext.insert(6, 'x\n')
      await session.save()
      expect(files.get('a.md')).toBe('# one\r\nx\r\nand two\r\n')
      await session.close()
    })

    it('saves a copy with them, too', async () => {
      const session = await repository.openLocal('a.md', user)
      saveFileAs.mockResolvedValueOnce(null)
      await session.saveAs()
      expect(saveFileAs).toHaveBeenLastCalledWith('a.md', windows)
      await session.close()
    })

    it('has plain ones after reloading and reverting', async () => {
      const session = await repository.openLocal('a.md', user)
      session.reload('three\r\nfour')
      expect([session.text(), session.isDirty()]).toEqual(['three\nfour', false])
      session.revert('five\r\nsix')
      expect([session.text(), session.isDirty()]).toEqual(['five\nsix', false])
      expect(session.baseText()).toBe('five\r\nsix')
      await session.close()
    })

    it('has plain ones in a draft that was kept with others', async () => {
      const doc = new Y.Doc()
      doc.getText('content').insert(0, '# one\r\ntwo\r\ndraft')
      doc.getMap('meta').set('base', windows)
      states.set('l:a.md', Y.encodeStateAsUpdate(doc))
      const session = await repository.openLocal('a.md', user)
      expect([session.text(), session.isDirty()]).toEqual(['# one\ntwo\ndraft', true])
      expect(session.binding.undoManager.undoStack).toHaveLength(0)
      await session.close()
    })
  })

  it('persists in the background, debounced', async () => {
    const session = await repository.openLocal('a.md', user)
    session.binding.ytext.insert(0, 'x')
    expect(states.size).toBe(0)
    await vi.advanceTimersByTimeAsync(500)
    expect(states.size).toBe(1)
    await session.close()
  })

  it('does not put disk loads or reloads on the undo stack', async () => {
    const session = await repository.openLocal('a.md', user)
    session.reload('from disk again')
    expect(session.binding.undoManager.undoStack).toHaveLength(0)
    expect(session.text()).toBe('from disk again')
    expect(session.baseText()).toBe('from disk again')
    await session.close()
  })
})

describe('remote sessions', () => {
  it('know what file they were made of, which syncs with the text', async () => {
    const [owner, reader] = [
      await repository.openRemote('d1', null, user),
      await repository.openRemote('d1', null, user),
    ]
    const named = vi.fn()
    reader.onFileName(named)
    expect(owner.fileName()).toBeNull()
    owner.fill({ text: 'print()', name: 'main.py' })
    expect(owner.text()).toBe('print()')
    expect(owner.fileName()).toBe('main.py')

    const update = Y.encodeStateAsUpdate(owner.binding.ytext.doc!)
    Y.applyUpdate(reader.binding.ytext.doc!, update)
    expect(named).toHaveBeenCalledOnce()
    expect(reader.text()).toBe('print()')
    expect(reader.fileName()).toBe('main.py')
    owner.binding.undoManager.undo()
    expect(owner.text()).toBe('print()')
    await owner.close()
    await reader.close()

    const offline = await repository.openRemote('d1', null, user)
    expect(offline.fileName()).toBe('main.py')
    await offline.close()
  })

  it('leave Markdown unmarked, and believe nothing that is no name', async () => {
    const session = await repository.openRemote('d2', null, user)
    const { doc } = session.binding.ytext
    const named = vi.fn()
    const stop = session.onFileName(named)
    session.fill({ text: '# a', name: null })
    expect(session.fileName()).toBeNull()
    expect(named).not.toHaveBeenCalled()
    doc!.getMap('meta').set('file', { evil: true })
    expect(session.fileName()).toBeNull()
    stop()
    named.mockClear()
    doc!.getMap('meta').set('file', 'a.json')
    expect(named).not.toHaveBeenCalled()
    await session.close()
  })
})
