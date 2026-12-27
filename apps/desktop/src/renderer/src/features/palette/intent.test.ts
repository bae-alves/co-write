import { COMMANDS, type MenuCommand } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPaletteIntents } from './intent'
import { usePalette } from './model'

function setup(...greyed: MenuCommand[]) {
  const pending: (() => void)[] = []
  const deps = {
    applies: vi.fn((command: MenuCommand) => !greyed.includes(command)),
    dispatch: vi.fn<(command: MenuCommand) => void>(),
    closeDialog: vi.fn(),
    schedule: (task: () => void) => {
      pending.push(task)
      return () => {}
    },
  }
  const intents = createPaletteIntents({ model: usePalette, ...deps })
  return { ...deps, intents, flush: () => pending.splice(0).forEach((task) => task()) }
}

const state = () => usePalette.getState().state
const labels = () => state().items.map(({ label }) => label)
const selected = () => state().items[state().selected]?.id

beforeEach(() => usePalette.setState(usePalette.getInitialState(), true))

describe('command palette', () => {
  it('offers every command but itself, in the order of the menus', () => {
    const { intents } = setup()
    intents.show()
    expect(state().items.map(({ id }) => id)).toEqual(
      COMMANDS.map(({ id }) => id).filter((id) => id !== 'command-palette'),
    )
    expect(state().items[0]).toEqual({
      id: 'open-folder',
      label: 'Open Folder…',
      menu: 'File',
      shortcut: 'Ctrl+O',
      marks: [],
      enabled: true,
    })
    expect(state()).toMatchObject({ query: '', selected: 0 })
  })

  it('tells where a command is that has a menu of its own, and one without a shortcut', () => {
    const { intents } = setup()
    intents.show()
    const find = (id: MenuCommand) => state().items.find((item) => item.id === id)!
    expect(find('heading-2').menu).toBe('Format › Heading')
    expect(find('export-pdf')).toMatchObject({ menu: 'File', shortcut: null })
  })

  it('finds a command by some of its letters, the best match first', () => {
    const { intents } = setup()
    intents.show()
    intents.search('gtl')
    expect(labels()[0]).toBe('Go to Line…')
    expect(state().items[0]!.marks).toEqual([0, 3, 6])
    intents.search('zzz')
    expect(labels()).toEqual([])
    intents.search('')
    expect(labels()).toHaveLength(COMMANDS.length - 1)
  })

  it('greys out what does not apply, and starts with what does', () => {
    const { intents } = setup('save', 'save-as')
    intents.show()
    intents.search('save')
    expect(state().items.map(({ id, enabled }) => [id, enabled])).toEqual(
      expect.arrayContaining([
        ['save', false],
        ['save-as', false],
      ]),
    )
    intents.search('fold')
    expect(selected()).toBe('open-folder')
    intents.search('bold')
    expect(selected()).toBe('bold')
  })

  it('selects the first one that applies, or the first if none does', () => {
    const { intents } = setup('open-folder', 'open-file')
    intents.show()
    expect(selected()).toBe('new-file')
    const none = setup(...COMMANDS.map(({ id }) => id))
    none.intents.show()
    expect(state().selected).toBe(0)
  })

  it('moves round the list', () => {
    const { intents } = setup()
    intents.show()
    intents.move(-1)
    expect(state().selected).toBe(COMMANDS.length - 2)
    intents.move(1)
    expect(state().selected).toBe(0)
    intents.search('zzz')
    intents.move(1)
    expect(state().selected).toBe(0)
  })

  it('runs the chosen command once the palette is gone and the focus is back', () => {
    const { intents, dispatch, closeDialog, flush } = setup()
    intents.show()
    intents.search('bold')
    intents.choose()
    expect(closeDialog).toHaveBeenCalledOnce()
    expect(dispatch).not.toHaveBeenCalled()
    flush()
    expect(dispatch).toHaveBeenCalledExactlyOnceWith('bold')
    intents.show()
    intents.choose(2)
    flush()
    expect(dispatch).toHaveBeenLastCalledWith('new-file')
  })

  it('does nothing for a command that does not apply, nor for none', () => {
    const { intents, dispatch, closeDialog, flush } = setup('open-folder')
    intents.show()
    intents.choose(0)
    intents.search('zzz')
    intents.choose()
    flush()
    expect(closeDialog).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('starts afresh each time', () => {
    const { intents, applies } = setup()
    intents.show()
    intents.search('bold')
    applies.mockReturnValue(false)
    intents.show()
    expect(state()).toMatchObject({ query: '', selected: 0 })
    expect(state().items[0]!.enabled).toBe(false)
  })
})
