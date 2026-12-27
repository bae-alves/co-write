/**
 * Every command the app offers: the one list behind the native menus, the shortcuts and the
 * renderer's command routing. Order is menu order; a separator goes between groups.
 */
export const MENUS = ['file', 'edit', 'format', 'view', 'go', 'window'] as const
export type MenuName = (typeof MENUS)[number]

export interface CommandSpec {
  readonly id: string
  readonly label: string
  readonly menu: MenuName
  readonly group: string
  /** Electron accelerator syntax. */
  readonly accelerator?: string
  /** `false`: the shortcut is only shown; the editor's keymap (or a text field) handles the key. */
  readonly registerAccelerator?: false
}

export const COMMANDS = [
  {
    id: 'open-folder',
    label: 'Open Folder…',
    menu: 'file',
    group: 'open',
    accelerator: 'Ctrl+O',
  },
  { id: 'new-file', label: 'New File…', menu: 'file', group: 'open', accelerator: 'Ctrl+N' },
  { id: 'save', label: 'Save', menu: 'file', group: 'save', accelerator: 'Ctrl+S' },
  { id: 'settings', label: 'Settings…', menu: 'file', group: 'settings', accelerator: 'Ctrl+,' },
  { id: 'close-file', label: 'Close File', menu: 'file', group: 'close', accelerator: 'Ctrl+W' },
  {
    id: 'undo',
    label: 'Undo',
    menu: 'edit',
    group: 'history',
    accelerator: 'Ctrl+Z',
    registerAccelerator: false,
  },
  {
    id: 'redo',
    label: 'Redo',
    menu: 'edit',
    group: 'history',
    accelerator: 'Ctrl+Shift+Z',
    registerAccelerator: false,
  },
  { id: 'find', label: 'Find…', menu: 'edit', group: 'search', accelerator: 'Ctrl+F' },
  { id: 'replace', label: 'Replace…', menu: 'edit', group: 'search', accelerator: 'Ctrl+H' },
  {
    id: 'toggle-files',
    label: 'Toggle Files',
    menu: 'view',
    group: 'columns',
    accelerator: 'Ctrl+Shift+B',
  },
  {
    id: 'toggle-source',
    label: 'Toggle Source',
    menu: 'view',
    group: 'columns',
    accelerator: 'Ctrl+Shift+E',
  },
  {
    id: 'toggle-preview',
    label: 'Toggle Preview',
    menu: 'view',
    group: 'columns',
    accelerator: 'Ctrl+Shift+V',
  },
  {
    id: 'toggle-wrap',
    label: 'Wrap Long Lines',
    menu: 'view',
    group: 'editor',
    accelerator: 'Alt+Z',
  },
  { id: 'go-to-line', label: 'Go to Line…', menu: 'go', group: 'line', accelerator: 'Ctrl+G' },
] as const satisfies readonly CommandSpec[]

export type MenuCommand = (typeof COMMANDS)[number]['id']

export function commandById(id: MenuCommand): CommandSpec {
  return COMMANDS.find((command) => command.id === id)!
}
