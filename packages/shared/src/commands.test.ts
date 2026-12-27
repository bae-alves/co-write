import { describe, expect, it } from 'vitest'
import { COMMANDS, commandById, FORMAT_COMMANDS, MENUS, type CommandSpec } from './commands'
import { MenuCommandSchema } from './ipc'

const all: readonly CommandSpec[] = COMMANDS

describe('command catalog', () => {
  it('gives every command a unique id and a label', () => {
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length)
    for (const command of all) expect(command.label, command.id).not.toBe('')
  })

  it('is exactly what the menu command schema accepts', () => {
    expect([...MenuCommandSchema.options].sort()).toEqual(all.map((c) => c.id).sort())
  })

  it('puts every command in a known menu', () => {
    for (const command of all) expect(MENUS, command.id).toContain(command.menu)
  })

  it('never gives two commands the same shortcut', () => {
    const shortcuts = all.flatMap((c) => c.accelerator ?? [])
    expect(new Set(shortcuts).size).toBe(shortcuts.length)
  })

  it('keeps the commands of a group next to each other, so menus need no sorting', () => {
    const runs = all
      .map((c) => `${c.menu}/${c.group}`)
      .filter((key, index, keys) => key !== keys[index - 1])
    expect(new Set(runs).size).toBe(runs.length)
  })

  it('looks commands up by id', () => {
    expect(commandById('save')).toMatchObject({ label: 'Save', accelerator: 'Ctrl+S' })
  })

  it('leaves Ctrl+B to bold: the files column toggles with Ctrl+Shift+B', () => {
    expect(commandById('toggle-files').accelerator).toBe('Ctrl+Shift+B')
  })

  it.each([
    ['open-file', 'file', undefined],
    ['show-outline', 'view', 'Ctrl+Shift+O'],
    ['save-as', 'file', 'Ctrl+Shift+S'],
    ['find', 'edit', 'Ctrl+F'],
    ['replace', 'edit', 'Ctrl+H'],
    ['go-to-line', 'go', 'Ctrl+G'],
    ['quick-open', 'go', 'Ctrl+P'],
    ['find-in-files', 'edit', 'Ctrl+Shift+F'],
    ['go-back', 'go', 'Ctrl+Alt+-'],
    ['go-forward', 'go', 'Ctrl+Shift+-'],
    ['next-tab', 'go', 'Ctrl+PageDown'],
    ['previous-tab', 'go', 'Ctrl+PageUp'],
    ['settings', 'file', 'Ctrl+,'],
    ['toggle-wrap', 'view', 'Alt+Z'],
    ['bold', 'format', 'Ctrl+B'],
    ['italic', 'format', 'Ctrl+I'],
    ['strikethrough', 'format', 'Ctrl+Shift+X'],
    ['inline-code', 'format', 'Ctrl+E'],
    ['link', 'format', 'Ctrl+K'],
    ['heading-1', 'format', 'Ctrl+1'],
    ['heading-6', 'format', 'Ctrl+6'],
    ['paragraph', 'format', 'Ctrl+0'],
    ['numbered-list', 'format', 'Ctrl+Shift+7'],
    ['bullet-list', 'format', 'Ctrl+Shift+8'],
    ['task-list', 'format', 'Ctrl+Shift+9'],
    ['quote', 'format', 'Ctrl+Shift+.'],
  ] as const)('puts %s in the %s menu', (id, menu, accelerator) => {
    expect(commandById(id).menu).toBe(menu)
    expect(commandById(id).accelerator).toBe(accelerator)
  })

  it('only shows the shortcuts of formats, which the editor handles', () => {
    for (const command of FORMAT_COMMANDS) {
      expect(command.registerAccelerator, command.id).toBe(command.accelerator ? false : undefined)
    }
    expect(FORMAT_COMMANDS.map((c) => c.id)).toEqual(
      all.filter((c) => c.menu === 'format').map((c) => c.id),
    )
  })

  it('closes the file with Ctrl+W, leaving the window to Ctrl+Shift+W', () => {
    expect(commandById('close-file').accelerator).toBe('Ctrl+W')
  })
})
