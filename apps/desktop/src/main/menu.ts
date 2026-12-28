import {
  COMMANDS,
  FORMAT_COMMANDS,
  MENUS,
  type CommandSpec,
  type MenuCommand,
  type MenuName,
  type RecentFolder,
} from '@co-write/shared'
import type { MenuItemConstructorOptions } from 'electron'

type Item = MenuItemConstructorOptions
type Send = (command: MenuCommand) => void

const title = (menu: MenuName): string => `${menu[0]!.toUpperCase()}${menu.slice(1)}`

/** What Electron does by itself, placed after the catalog group it is keyed by. */
const NATIVE: Partial<Record<MenuName, Readonly<Record<string, readonly Item[][]>>>> = {
  file: { close: [[{ role: 'quit' }]] },
  edit: {
    history: [
      [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'delete' }],
      [{ role: 'selectAll' }],
    ],
  },
  view: {
    columns: [
      // Ctrl+0 makes a paragraph, next to Ctrl+1 for a heading.
      [{ role: 'resetZoom', accelerator: 'Ctrl+Shift+0' }, { role: 'zoomIn' }, { role: 'zoomOut' }],
      [{ role: 'togglefullscreen' }],
    ],
  },
}

/** Ctrl+W closes the file, so the window menu is spelled out instead of `role: 'windowMenu'`. */
const WINDOW: Item[] = [
  { role: 'minimize' },
  { role: 'close', label: 'Close Window', accelerator: 'Ctrl+Shift+W' },
]

/** `groups` flattened into one menu, with a separator between groups. */
export const separated = (groups: readonly (readonly Item[])[]): Item[] =>
  groups
    .filter((group) => group.length > 0)
    .flatMap((group, index) => (index > 0 ? [{ type: 'separator' }, ...group] : group))

function commandGroups(menu: MenuName, send: Send, more: Item = {}): Map<string, Item[]> {
  const groups = new Map<string, Item[]>()
  for (const command of COMMANDS as readonly (CommandSpec & { id: MenuCommand })[]) {
    if (command.menu !== menu) continue
    const { id, label, group, submenu, accelerator, registerAccelerator } = command
    const item: Item = {
      id,
      label,
      ...(accelerator && { accelerator }),
      ...(registerAccelerator === false && { registerAccelerator }),
      click: () => send(id),
      ...more,
    }
    const items = groups.get(group) ?? []
    groups.set(group, items)
    const parent = items.find((other) => submenu && other.label === submenu)
    if (parent) (parent.submenu as Item[]).push(item)
    else items.push(submenu ? { label: submenu, submenu: [item] } : item)
  }
  return groups
}

/** The catalog's items for one menu, for use in another one (the context menu). */
export const commandItems = (menu: MenuName, send: Send): Item[] =>
  separated([...commandGroups(menu, send).values()])

/**
 * Whether the menu bar offers the formats. It is one for all windows, so this is up to the
 * document of the one that has the focus.
 */
export function enableFormats(
  menu: { getMenuItemById(id: string): { enabled: boolean } | null } | null,
  on: boolean,
): void {
  for (const { id } of FORMAT_COMMANDS) {
    const item = menu?.getMenuItemById(id)
    if (item) item.enabled = on
  }
}

const recentMenu = (recent: readonly RecentFolder[], open: (id: string) => void): Item => ({
  label: 'Open Recent',
  submenu:
    recent.length > 0
      ? recent.map(({ id, path }) => ({
          label: path.replaceAll('&', '&&'), // a single one underlines the letter after it
          click: () => open(id),
        }))
      : [{ label: 'No Recent Folders', enabled: false }],
})

export interface MenuOptions {
  readonly isDev: boolean
  /** Forwards a command to the renderer. */
  readonly send: Send
  readonly recent: readonly RecentFolder[]
  readonly openRecent: (id: string) => void
}

/** The native menus, built from the command catalog. */
export function menuTemplate({ isDev, send, recent, openRecent }: MenuOptions): Item[] {
  return MENUS.flatMap((menu) => {
    // See `enableFormats`.
    const more = menu === 'format' ? { enabled: false } : {}
    const groups = [...commandGroups(menu, send, more)].flatMap(([name, items]) => [
      menu === 'file' && name === 'open' ? [...items, recentMenu(recent, openRecent)] : items,
      ...(NATIVE[menu]?.[name] ?? []),
    ])
    if (menu === 'window') groups.push(WINDOW)
    if (menu === 'view' && isDev) groups.push([{ role: 'toggleDevTools' }])
    const submenu = separated(groups)
    return submenu.length > 0 ? [{ label: title(menu), submenu }] : []
  })
}
