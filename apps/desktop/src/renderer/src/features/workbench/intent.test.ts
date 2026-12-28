import { columnsOf } from '@co-write/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { createWorkbenchIntents, lockOf, shownColumns } from './intent'
import { useWorkbench, type Column } from './model'
import type { ColumnPrefs, WorkbenchRepository } from './repository'

function setup(saved: Partial<ColumnPrefs> | null = null, has = columnsOf(null)) {
  const stored: ColumnPrefs[] = []
  const repository: WorkbenchRepository = {
    loadColumns: () => saved,
    storeColumns: (columns) => stored.push(columns),
  }
  const intents = createWorkbenchIntents({
    model: useWorkbench,
    repository,
    openColumns: () => has,
  })
  return { intents, stored, state: () => useWorkbench.getState().state }
}

beforeEach(() => {
  useWorkbench.setState(useWorkbench.getInitialState(), true)
})

describe('workbench intents', () => {
  it('shows all three columns by default', () => {
    const { intents, state } = setup()
    intents.load()
    expect(state()).toEqual({
      tag: 'ready',
      columns: { files: true, source: true, preview: true },
      sidebar: 'files',
      dialog: null,
    })
  })

  it('restores saved columns, ignoring missing keys', () => {
    const { intents, state } = setup({ files: false })
    intents.load()
    expect(state()).toMatchObject({ columns: { files: false, source: true, preview: true } })
  })

  it('toggles a column and remembers it', () => {
    const { intents, state, stored } = setup()
    intents.toggle('preview')
    expect(state()).toMatchObject({ columns: { preview: false } })
    intents.toggle('preview')
    expect(state()).toMatchObject({ columns: { preview: true } })
    expect(stored).toEqual([
      { files: true, source: true, preview: false },
      { files: true, source: true, preview: true },
    ])
  })

  it('shows another view of the sidebar, and the column it is in', () => {
    const { intents, state, stored } = setup({ files: false })
    intents.showSidebar('search')
    expect(state()).toMatchObject({ sidebar: 'search', columns: { files: true } })
    expect(stored).toEqual([{ files: true, source: true, preview: true }])
    intents.showSidebar('outline')
    intents.toggle('files')
    expect(state()).toMatchObject({ sidebar: 'outline', columns: { files: false } })
    intents.openDialog('settings')
    intents.toggle('files')
    expect(state()).toMatchObject({ sidebar: 'outline', columns: { files: true } })
    expect(stored).toHaveLength(3)
  })

  it('can hide a column for this window only', () => {
    const { intents, state, stored } = setup()
    intents.setVisible('files', false, { remember: false })
    expect(state()).toMatchObject({ columns: { files: false } })
    expect(stored).toEqual([])
    intents.toggle('preview')
    expect(stored).toEqual([{ files: true, source: true, preview: false }])
  })

  it('never hides both source and preview', () => {
    const { intents, state, stored } = setup()
    intents.toggle('preview')
    intents.toggle('source')
    expect(state()).toMatchObject({ columns: { source: true, preview: false } })
    intents.toggle('files')
    expect(state()).toMatchObject({ columns: { files: false } })
    expect(stored).toHaveLength(2)
  })

  it('repairs a saved layout with neither source nor preview', () => {
    const { intents, state } = setup({ source: false, preview: false })
    intents.load()
    expect(state()).toMatchObject({ columns: { source: true, preview: false } })
  })

  it('follows a column dragged shut or open', () => {
    const { intents, state } = setup()
    intents.setVisible('files', false)
    expect(state()).toMatchObject({ columns: { files: false } })
    intents.setVisible('files', true)
    expect(state()).toMatchObject({ columns: { files: true } })
  })

  it('reveals a hidden column without touching visible ones', () => {
    const { intents, state, stored } = setup({ source: false })
    intents.reveal('source')
    intents.reveal('files')
    expect(state()).toMatchObject({ columns: { files: true, source: true } })
    expect(stored).toHaveLength(1)
  })

  it('opens and closes dialogs', () => {
    const { intents, state } = setup()
    intents.openDialog('sign-in')
    expect(state()).toMatchObject({ dialog: { kind: 'sign-in', busy: false, error: null } })
    intents.closeDialog()
    expect(state()).toMatchObject({ dialog: null })
  })

  it('knows which file a dialog is about, also while it is busy or has failed', async () => {
    const { intents, state } = setup()
    intents.openDialog('rename', 'docs/a.md')
    expect(state()).toMatchObject({ dialog: { kind: 'rename', path: 'docs/a.md' } })
    await intents.submitDialog(async () => {
      expect(state()).toMatchObject({ dialog: { path: 'docs/a.md', busy: true } })
      return 'exists'
    })
    expect(state()).toMatchObject({ dialog: { path: 'docs/a.md', error: 'exists' } })
    intents.openDialog('new-file')
    expect(state()).toMatchObject({ dialog: { path: null } })
  })

  it('closes a dialog whose action succeeds', async () => {
    const { intents, state } = setup()
    intents.openDialog('new-file')
    let finish!: (value: string | null) => void
    const pending = intents.submitDialog(() => new Promise((resolve) => (finish = resolve)))
    expect(state()).toMatchObject({ dialog: { busy: true } })
    finish(null)
    await pending
    expect(state()).toMatchObject({ dialog: null })
  })

  it('keeps a dialog open with the error when its action fails', async () => {
    const { intents, state } = setup()
    intents.openDialog('new-file')
    await intents.submitDialog(async () => 'File exists')
    expect(state()).toMatchObject({
      dialog: { kind: 'new-file', busy: false, error: 'File exists' },
    })
    await intents.submitDialog(async () => {
      throw new Error('boom')
    })
    expect(state()).toMatchObject({ dialog: { error: 'boom' } })
  })
})

describe('a file without a preview', () => {
  const text = columnsOf('text')
  const columns = (files: boolean, source: boolean, preview: boolean) => ({
    files,
    source,
    preview,
  })

  it.each([
    [columns(true, true, true), columns(true, true, false)],
    [columns(false, true, false), columns(false, true, false)],
    // All it has, if it has nothing of what the user wants.
    [columns(false, false, true), columns(false, true, false)],
  ])('shows of %j only %j', (wanted, shown) => {
    expect(shownColumns(wanted, text)).toEqual(shown)
    expect(shownColumns(wanted, columnsOf('markdown'))).toEqual(wanted)
  })

  it.each<[Column, ReturnType<typeof lockOf>]>([
    ['files', null],
    ['source', 'only'],
    ['preview', 'missing'],
  ])('%s: %s', (column, lock) => {
    expect(lockOf(columns(true, true, true), text, column)).toBe(lock)
    expect(lockOf(columns(true, true, true), columnsOf('markdown'), column)).toBeNull()
  })

  it('leaves the layout of other files as it was', () => {
    const { intents, state, stored } = setup({ source: false }, text)
    intents.load()
    expect(intents.shows('source')).toBe(true)
    expect(intents.shows('preview')).toBe(false)
    intents.toggle('preview')
    intents.toggle('source')
    expect(state()).toMatchObject({ columns: { source: false, preview: true } })
    expect(stored).toEqual([])
    intents.toggle('files')
    expect(state()).toMatchObject({ columns: { files: false, source: false, preview: true } })
  })
})
