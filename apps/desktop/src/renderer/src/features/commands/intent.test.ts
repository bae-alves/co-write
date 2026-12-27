// @vitest-environment jsdom
import { COMMANDS, type MenuCommand } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalDocument, RemoteDocument } from '@/features/document/model'
import { applies, closeFile, createCommandIntents, type Situation } from './intent'

function setup() {
  const run = Object.fromEntries(COMMANDS.map((c) => [c.id, vi.fn()])) as unknown as Record<
    MenuCommand,
    ReturnType<typeof vi.fn<() => void>>
  >
  let listener: ((command: MenuCommand) => void) | null = null
  let mouse: ((command: MenuCommand) => void) | null = null
  const stop = vi.fn(() => void (listener = null))
  const setFormatting = vi.fn()
  const intents = createCommandIntents({
    repository: {
      setFormatting,
      onMenuCommand: (next) => {
        listener = next
        return stop
      },
      onMouseCommand: (next) => {
        mouse = next
        return () => void (mouse = null)
      },
    },
    run,
    situation: () => ({
      document: { tag: 'empty' },
      project: { tag: 'none', error: null, recent: [] },
      page: false,
      places: { back: false, forward: false },
      tabs: 0,
      locked: () => false,
    }),
  })
  return {
    intents,
    setFormatting,
    run,
    stop,
    choose: (command: MenuCommand) => listener?.(command),
    press: (command: MenuCommand) => mouse?.(command),
  }
}

describe('command intents', () => {
  it('runs the command it is given and no other', () => {
    const { intents, run } = setup()
    intents.dispatch('save')
    expect(run.save).toHaveBeenCalledOnce()
    expect(run['new-file']).not.toHaveBeenCalled()
  })

  it('knows what applies now', () => {
    const { intents } = setup()
    expect([intents.applies('save'), intents.applies('settings')]).toEqual([false, true])
  })

  it('tells the menus when there is something to format', () => {
    const { intents, setFormatting } = setup()
    intents.offerFormats(true)
    intents.offerFormats(false)
    expect(setFormatting.mock.calls).toEqual([[true], [false]])
  })

  it('runs commands chosen in the native menu or with the mouse until told to stop', () => {
    const { intents, run, stop, choose, press } = setup()
    const unlisten = intents.listen()
    choose('open-folder')
    expect(run['open-folder']).toHaveBeenCalledOnce()
    press('go-back')
    expect(run['go-back']).toHaveBeenCalledOnce()
    unlisten()
    press('go-back')
    expect(run['go-back']).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalled()
    choose('open-folder')
    expect(run['open-folder']).toHaveBeenCalledOnce()
  })
})

describe('which commands apply', () => {
  const ref = { kind: 'local', path: 'a.md' } as const
  const local: LocalDocument & { tag: 'local' } = {
    tag: 'local',
    session: 1,
    title: 'a.md',
    ref,
    kind: 'markdown',
    dirty: false,
    saving: false,
    diskChanged: false,
    error: null,
  }
  const shared: RemoteDocument & { tag: 'synced' } = {
    tag: 'synced',
    session: 1,
    title: 'Shared',
    kind: 'markdown',
    ref: { kind: 'remote', docId: 'x' },
    role: 'editor',
    peers: [],
  }
  const folder = {
    tag: 'open',
    name: 'x',
    tree: [],
    collapsed: [],
    file: null,
    error: null,
  } as const
  const nothing: Situation = {
    document: { tag: 'empty' },
    project: { tag: 'none', error: null, recent: [] },
    page: false,
    places: { back: false, forward: false },
    tabs: 0,
    locked: () => false,
  }
  /** Those of `commands` that apply. */
  const of = (commands: MenuCommand[], situation: Partial<Situation>) =>
    commands.filter((command) => applies(command, { ...nothing, ...situation }))

  const FILE: MenuCommand[] = ['save', 'save-as', 'revert-file']
  const TEXT: MenuCommand[] = ['undo', 'redo', 'find', 'replace', 'go-to-line']
  const EXPORT: MenuCommand[] = ['export-html', 'export-pdf', 'print']
  const FORMAT: MenuCommand[] = ['bold', 'heading-3', 'task-list']

  it('without a document: only what needs none', () => {
    expect(of([...FILE, ...TEXT, ...EXPORT, ...FORMAT], {})).toEqual([])
    const always: MenuCommand[] = ['open-folder', 'open-file', 'settings', 'close-file']
    const views: MenuCommand[] = ['toggle-files', 'show-outline', 'toggle-wrap', 'quick-open']
    expect(of([...always, ...views], {})).toEqual([...always, ...views])
  })

  it('files are saved, and reverted if there is something to revert', () => {
    expect(of(FILE, { document: local })).toEqual(['save', 'save-as'])
    expect(of(FILE, { document: { ...local, dirty: true } })).toEqual(FILE)
    expect(of(FILE, { document: { ...local, diskChanged: true } })).toEqual(FILE)
    expect(of(FILE, { document: shared })).toEqual([])
  })

  it('text is searched by everyone and changed by those who may', () => {
    expect(of([...TEXT, ...FORMAT], { document: shared })).toEqual([...TEXT, ...FORMAT])
    const document = { ...shared, role: 'viewer' as const }
    expect(of([...TEXT, ...FORMAT], { document })).toEqual(['find', 'go-to-line'])
    expect(of([...TEXT, ...FORMAT], { document: { ...local, kind: 'svg' } })).toEqual(TEXT)
    expect(of(TEXT, { document: { tag: 'viewed', ref, title: 'a.png' } })).toEqual([])
  })

  it('only a rendered page can be exported', () => {
    expect(of(EXPORT, { page: true })).toEqual(EXPORT)
  })

  it('files are made in folders, and searched in single ones too', () => {
    const commands: MenuCommand[] = ['new-file', 'find-in-files']
    expect(of(commands, {})).toEqual([])
    expect(of(commands, { project: folder })).toEqual(commands)
    expect(of(commands, { project: { ...folder, file: 'a.md' } })).toEqual(['find-in-files'])
  })

  it('a column that has to stay, or that the file lacks, is not toggled', () => {
    const commands: MenuCommand[] = ['toggle-files', 'toggle-source', 'toggle-preview']
    expect(of(commands, {})).toEqual(commands)
    expect(of(commands, { locked: (column) => column === 'source' })).toEqual([
      'toggle-files',
      'toggle-preview',
    ])
  })

  it('there has to be a place to go to', () => {
    const commands: MenuCommand[] = ['go-back', 'go-forward']
    expect(of(commands, {})).toEqual([])
    expect(of(commands, { places: { back: true, forward: false } })).toEqual(['go-back'])
    expect(of(commands, { places: { back: false, forward: true } })).toEqual(['go-forward'])
  })

  it('there has to be another tab to go to', () => {
    const commands: MenuCommand[] = ['next-tab', 'previous-tab']
    expect(of(commands, { tabs: 1 })).toEqual([])
    expect(of(commands, { tabs: 2 })).toEqual(commands)
  })
})

describe('closeFile', () => {
  const close = vi.fn(async () => {})
  const closeWindow = vi.fn()
  beforeEach(() => {
    close.mockClear()
    closeWindow.mockClear()
  })

  it('closes the open file and keeps the window', async () => {
    await closeFile({ somethingOpen: () => true, close, closeWindow })
    expect(close).toHaveBeenCalledOnce()
    expect(closeWindow).not.toHaveBeenCalled()
  })

  it('closes the window when no file is open', async () => {
    await closeFile({ somethingOpen: () => false, close, closeWindow })
    expect(close).not.toHaveBeenCalled()
    expect(closeWindow).toHaveBeenCalledOnce()
  })
})
