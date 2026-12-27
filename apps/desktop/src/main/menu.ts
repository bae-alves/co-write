import {
  COMMANDS,
  MENUS,
  type CommandSpec,
  type MenuCommand,
  type MenuName,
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
      [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }],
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

function commandGroups(menu: MenuName, send: Send): Map<string, Item[]> {
  const groups = new Map<string, Item[]>()
  for (const command of COMMANDS as readonly (CommandSpec & { id: MenuCommand })[]) {
    if (command.menu !== menu) continue
    const { id, label, group, accelerator, registerAccelerator } = command
    const item: Item = {
      id,
      label,
      ...(accelerator && { accelerator }),
      ...(registerAccelerator === false && { registerAccelerator }),
      click: () => send(id),
    }
    groups.set(group, [...(groups.get(group) ?? []), item])
  }
  return groups
}

/** The catalog's items for one menu, for use in another one (the context menu). */
export const commandItems = (menu: MenuName, send: Send): Item[] =>
  separated([...commandGroups(menu, send).values()])

/** The native menus, built from the command catalog; `send` forwards a command to the renderer. */
export function menuTemplate({ isDev, send }: { isDev: boolean; send: Send }): Item[] {
  return MENUS.flatMap((menu) => {
    const groups = [...commandGroups(menu, send)].flatMap(([name, items]) => [
      items,
      ...(NATIVE[menu]?.[name] ?? []),
    ])
    if (menu === 'window') groups.push(WINDOW)
    if (menu === 'view' && isDev) groups.push([{ role: 'toggleDevTools' }])
    const submenu = separated(groups)
    return submenu.length > 0 ? [{ label: title(menu), submenu }] : []
  })
}
