import {
  COMMANDS,
  FORMAT_COMMANDS,
  type CommandSpec,
  type MenuCommand,
  type RecentFolder,
} from '@co-write/shared'
import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { commandItems, enableFormats, menuTemplate } from './menu'

const submenu = (item: MenuItemConstructorOptions | undefined) =>
  (item?.submenu ?? []) as MenuItemConstructorOptions[]
const template = (isDev = false, send: (command: MenuCommand) => void = () => {}) =>
  menuTemplate({ isDev, send, recent: [], openRecent: () => {} })
const menu = (label: string, isDev = false) =>
  submenu(template(isDev).find((item) => item.label === label))
/** The items of a menu and of the menus in it. */
const everyItem = (item: MenuItemConstructorOptions | undefined): MenuItemConstructorOptions[] =>
  submenu(item).flatMap((inner) => [inner, ...everyItem(inner)])
const click = (item: MenuItemConstructorOptions | undefined) =>
  (item?.click as unknown as () => void)()

describe('menuTemplate', () => {
  it('shows every catalog command once, in its own menu', () => {
    const placed = template().flatMap((top) =>
      everyItem(top).flatMap((item) => (item.id ? [`${top.label}: ${item.id}`] : [])),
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

  describe('Open Recent', () => {
    const openRecent = vi.fn()
    const recentMenu = (recent: RecentFolder[]) => {
      const top = menuTemplate({ isDev: false, send: () => {}, recent, openRecent })
      const items = submenu(top[0])
      const at = items.findIndex((item) => item.label === 'Open Recent')
      return { items: submenu(items[at]), before: items[at - 1], after: items[at + 1] }
    }

    it('lists the folders below the other ways to open something', () => {
      const { items, before, after } = recentMenu([
        { id: 'a1', name: 'notes', path: '~/notes' },
        { id: 'b2', name: 'R&D', path: '~/R&D' },
      ])
      expect(before).toMatchObject({ id: 'new-file' })
      expect(after).toMatchObject({ type: 'separator' })
      // A single & would underline the next letter.
      expect(items.map((item) => item.label)).toEqual(['~/notes', '~/R&&D'])
      click(items[1])
      expect(openRecent).toHaveBeenCalledExactlyOnceWith('b2')
    })

    it('says so when there are none', () => {
      expect(recentMenu([]).items).toEqual([{ label: 'No Recent Folders', enabled: false }])
    })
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

  it('leaves Ctrl+0 to paragraphs, next to the headings', () => {
    const actualSize = menu('View').find((item) => item.role === 'resetZoom')
    expect(actualSize?.accelerator).toBe('Ctrl+Shift+0')
  })

  it('has the headings in a menu of their own', () => {
    const headings = menu('Format').find((item) => item.label === 'Heading')
    expect(submenu(headings).map((item) => item.id ?? item.type)).toEqual([
      ...[1, 2, 3, 4, 5, 6].map((level) => `heading-${level}`),
      'paragraph',
    ])
  })

  it('greys the formats out until there is something to format', () => {
    const items = everyItem({ submenu: menu('Format') }).filter((item) => item.id)
    expect(items.length).toBeGreaterThan(10)
    for (const item of items) expect(item.enabled, item.id).toBe(false)
    expect(menu('File').find((item) => item.id === 'save')).not.toHaveProperty('enabled')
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

describe('enableFormats', () => {
  it('switches every format on or off, and nothing else', () => {
    const items = new Map(COMMANDS.map(({ id }) => [id as string, { enabled: false }]))
    const appMenu = { getMenuItemById: (id: string) => items.get(id) ?? null }
    enableFormats(appMenu, true)
    const on = COMMANDS.filter(({ id }) => items.get(id)!.enabled)
    expect(on.map((c) => c.id)).toEqual(FORMAT_COMMANDS.map((c) => c.id))
    enableFormats(appMenu, false)
    expect([...items.values()].some((item) => item.enabled)).toBe(false)
    expect(() => enableFormats(null, true)).not.toThrow()
  })
})

describe('commandItems', () => {
  it('has formats that work, for the context menu of a source that can be formatted', () => {
    const send = vi.fn()
    const items = everyItem({ submenu: commandItems('format', send) })
    expect(items.some((item) => item.enabled === false)).toBe(false)
    click(items.find((item) => item.id === 'heading-2'))
    expect(send).toHaveBeenCalledExactlyOnceWith('heading-2')
  })

  it('gives another menu (the context menu) the same items', () => {
    const items = commandItems('view', () => {})
    expect(items.map((item) => item.id ?? item.type)).toEqual([
      'command-palette',
      'separator',
      'toggle-files',
      'toggle-source',
      'toggle-preview',
      'separator',
      'show-outline',
      'separator',
      'toggle-wrap',
    ])
  })
})
