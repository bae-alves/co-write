import type { DocRef, DocumentSummary, FileNode } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createQuickOpenIntents } from './intent'
import { useQuickOpen } from './model'

const file = (path: string): FileNode => ({ name: path.split('/').at(-1)!, path, kind: 'file' })
const tree: FileNode[] = [
  { name: 'docs', path: 'docs', kind: 'dir', children: [file('docs/plan.md'), file('docs/x.png')] },
  file('a.md'),
  file('readme.md'),
]
const shared: DocumentSummary[] = [
  { id: 'd1', title: 'Plan for May', role: 'editor', updatedAt: 1 } as DocumentSummary,
]
const local = (path: string): DocRef => ({ kind: 'local', path })

function setup({ recent = [] as DocRef[], open = null as DocRef | null, files = tree } = {}) {
  const deps = {
    model: useQuickOpen,
    files: () => files,
    shared: () => shared,
    recent: () => recent,
    open: () => open,
    openFile: vi.fn<(path: string) => Promise<void>>(async () => {}),
    openShared: vi.fn<(doc: DocumentSummary) => Promise<void>>(async () => {}),
    showDialog: vi.fn(),
    closeDialog: vi.fn(),
  }
  return { intents: createQuickOpenIntents(deps), ...deps }
}
const state = () => useQuickOpen.getState().state
const ids = () => state().items.map(({ id }) => id)

beforeEach(() => {
  useQuickOpen.setState(useQuickOpen.getInitialState(), true)
})

describe('quick open', () => {
  it('lists every file and shared document, with the first one selected', () => {
    const { intents, showDialog } = setup()
    intents.show()
    expect(showDialog).toHaveBeenCalledOnce()
    expect(ids()).toEqual(['docs/plan.md', 'docs/x.png', 'a.md', 'readme.md', 'shared:d1'])
    expect(state()).toMatchObject({ query: '', selected: 0 })
    expect(state().items[0]).toMatchObject({ label: 'plan.md', detail: 'docs', kind: 'text' })
    expect(state().items[1]).toMatchObject({ label: 'x.png', kind: 'image' })
    expect(state().items[4]).toMatchObject({
      label: 'Plan for May',
      detail: 'Shared',
      kind: 'shared',
    })
  })

  it('puts what was opened last first, and what is open after that', () => {
    const recent: DocRef[] = [
      local('a.md'),
      { kind: 'remote', docId: 'd1' },
      local('gone.md'),
      local('readme.md'),
    ]
    const { intents } = setup({ recent, open: local('a.md') })
    intents.show()
    expect(ids()).toEqual(['shared:d1', 'readme.md', 'a.md', 'docs/plan.md', 'docs/x.png'])
  })

  it('finds by path and title, best first, and marks what matched', () => {
    const { intents } = setup()
    intents.show()
    intents.search('plan')
    expect(ids().sort()).toEqual(['docs/plan.md', 'shared:d1'])
    intents.search('docsplan')
    expect(state().items).toMatchObject([
      { id: 'docs/plan.md', marks: { label: [0, 1, 2, 3], detail: [0, 1, 2, 3] } },
    ])
    intents.search('docs/plan')
    expect(state().items).toMatchObject([{ marks: { detail: [0, 1, 2, 3] } }])
    intents.search('a')
    expect(ids()[0]).toBe('a.md')
    intents.search('zzz')
    expect(state()).toMatchObject({ query: 'zzz', items: [] })
  })

  it('lets what was opened last win between equals', () => {
    const files = [file('a/note.md'), file('b/note.md'), file('c/note.md')]
    const { intents } = setup({ files, recent: [local('b/note.md')] })
    intents.show()
    intents.search('note')
    expect(ids()).toEqual(['b/note.md', 'a/note.md', 'c/note.md'])
  })

  it('shows no more than can be looked through', () => {
    const { intents } = setup({ files: Array.from({ length: 300 }, (_, i) => file(`n${i}.md`)) })
    intents.show()
    expect(ids()).toHaveLength(50)
    intents.search('n299')
    expect(ids()).toEqual(['n299.md'])
  })

  it('moves the selection around the ends, and to the top with a new query', () => {
    const { intents } = setup()
    intents.show()
    intents.move(-1)
    expect(state().selected).toBe(4)
    intents.move(1)
    expect(state().selected).toBe(0)
    intents.move(2)
    expect(state().selected).toBe(2)
    intents.search('md')
    expect(state().selected).toBe(0)
    intents.search('zzz')
    intents.move(1)
    expect(state().selected).toBe(0)
  })

  it('closes, then opens what is selected or clicked', async () => {
    const { intents, openFile, openShared, closeDialog } = setup()
    intents.show()
    intents.move(1)
    await intents.choose()
    expect(openFile).toHaveBeenCalledExactlyOnceWith('docs/x.png')
    expect(closeDialog.mock.invocationCallOrder[0]).toBeLessThan(
      openFile.mock.invocationCallOrder[0]!,
    )
    await intents.choose(4)
    expect(openShared).toHaveBeenCalledExactlyOnceWith(shared[0])
  })

  it('stays when there is nothing to open', async () => {
    const { intents, openFile, closeDialog } = setup()
    intents.show()
    intents.search('zzz')
    await intents.choose()
    expect(closeDialog).not.toHaveBeenCalled()
    expect(openFile).not.toHaveBeenCalled()
  })

  it('starts over the next time', () => {
    const { intents } = setup()
    intents.show()
    intents.search('zzz')
    intents.show()
    expect(state()).toMatchObject({ query: '', selected: 0 })
    expect(ids()).toHaveLength(5)
  })
})
