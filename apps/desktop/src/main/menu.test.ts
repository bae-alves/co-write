import { COMMANDS, type CommandSpec, type MenuCommand } from '@co-write/shared'
import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { commandItems, menuTemplate } from './menu'

const submenu = (item: MenuItemConstructorOptions | undefined) =>
  (item?.submenu ?? []) as MenuItemConstructorOptions[]
const template = (isDev = false, send: (command: MenuCommand) => void = () => {}) =>
  menuTemplate({ isDev, send })
const menu = (label: string, isDev = false) =>
  submenu(template(isDev).find((item) => item.label === label))
const click = (item: MenuItemConstructorOptions | undefined) =>
  (item?.click as unknown as () => void)()

describe('menuTemplate', () => {
  it('shows every catalog command once, in its own menu', () => {
    const placed = template().flatMap((top) =>
      submenu(top).flatMap((item) => (item.id ? [`${top.label}: ${item.id}`] : [])),
    )
    const expected = (COMMANDS as readonly CommandSpec[]).map(
      (c) => `${c.menu[0]!.toUpperCase()}${c.menu.slice(1)}: ${c.id}`,
    )
    expect(placed.sort()).toEqual(expected.sort())
  })

  it('sends the command an item stands for', () => {
    const send = vi.fn()
    const file = submenu(template(false, send).find((item) => item.label === 'File'))
    click(file.find((item) => item.id === 'save'))
    expect(send).toHaveBeenCalledExactlyOnceWith('save')
  })

  it('separates groups, never at the edges or twice in a row', () => {
    for (const top of [...template(), ...template(true)]) {
      const kinds = submenu(top).map((item) => item.type === 'separator')
      expect(kinds[0], top.label).toBe(false)
      expect(kinds.at(-1), top.label).toBe(false)
      expect(
        kinds.some((separator, i) => separator && kinds[i + 1]),
        top.label,
      ).toBe(false)
    }
  })

  it('only shows shortcuts that the editor handles itself', () => {
    const edit = menu('Edit')
    expect(edit.find((item) => item.id === 'undo')).toMatchObject({
      accelerator: 'Ctrl+Z',
      registerAccelerator: false,
    })
    expect(menu('File').find((item) => item.id === 'save')).not.toHaveProperty(
      'registerAccelerator',
    )
  })

  it('keeps the native editing, zoom and quit items', () => {
    const roles = (label: string) => menu(label).flatMap((item) => item.role ?? [])
    expect(roles('File')).toEqual(['quit'])
    expect(roles('Edit')).toEqual(['cut', 'copy', 'paste', 'delete', 'selectAll'])
    expect(roles('View')).toEqual(['resetZoom', 'zoomIn', 'zoomOut', 'togglefullscreen'])
  })

  it('offers the developer tools in development only', () => {
    const hasDevTools = (isDev: boolean) =>
      menu('View', isDev).some((item) => item.role === 'toggleDevTools')
    expect(hasDevTools(true)).toBe(true)
    expect(hasDevTools(false)).toBe(false)
  })

  it('closes the window with Ctrl+Shift+W, since Ctrl+W closes the file', () => {
    const items = menu('Window')
    expect(items.find((item) => item.role === 'close')).toMatchObject({
      label: 'Close Window',
      accelerator: 'Ctrl+Shift+W',
    })
    expect(items.some((item) => item.role === 'minimize')).toBe(true)
  })

  it('leaves out menus that have nothing in them', () => {
    for (const top of template()) expect(submenu(top), top.label).not.toEqual([])
  })
})

describe('commandItems', () => {
  it('gives another menu (the context menu) the same items', () => {
    const items = commandItems('view', () => {})
    expect(items.map((item) => item.id ?? item.type)).toEqual([
      'toggle-files',
      'toggle-source',
      'toggle-preview',
      'separator',
      'toggle-wrap',
    ])
  })
})
