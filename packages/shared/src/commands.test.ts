import { describe, expect, it } from 'vitest'
import { COMMANDS, commandById, MENUS, type CommandSpec } from './commands'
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
    ['find', 'edit', 'Ctrl+F'],
    ['replace', 'edit', 'Ctrl+H'],
    ['go-to-line', 'go', 'Ctrl+G'],
    ['settings', 'file', 'Ctrl+,'],
    ['toggle-wrap', 'view', 'Alt+Z'],
  ] as const)('puts %s in the %s menu', (id, menu, accelerator) => {
    expect(commandById(id)).toMatchObject({ menu, accelerator })
  })

  it('closes the file with Ctrl+W, leaving the window to Ctrl+Shift+W', () => {
    expect(commandById('close-file').accelerator).toBe('Ctrl+W')
  })
})
