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
  /** Items of a group with the same one are in a menu of their own, with this name. */
  readonly submenu?: string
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
  { id: 'open-file', label: 'Open File…', menu: 'file', group: 'open' },
  { id: 'new-file', label: 'New File…', menu: 'file', group: 'open', accelerator: 'Ctrl+N' },
  { id: 'save', label: 'Save', menu: 'file', group: 'save', accelerator: 'Ctrl+S' },
  {
    id: 'save-as',
    label: 'Save As…',
    menu: 'file',
    group: 'save',
    accelerator: 'Ctrl+Shift+S',
  },
  { id: 'revert-file', label: 'Revert File', menu: 'file', group: 'save' },
  { id: 'export-html', label: 'Export as HTML…', menu: 'file', group: 'export' },
  { id: 'export-pdf', label: 'Export as PDF…', menu: 'file', group: 'export' },
  { id: 'print', label: 'Print…', menu: 'file', group: 'export' },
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
    id: 'find-in-files',
    label: 'Find in Files…',
    menu: 'edit',
    group: 'search',
    accelerator: 'Ctrl+Shift+F',
  },
  {
    id: 'bold',
    label: 'Bold',
    menu: 'format',
    group: 'text',
    accelerator: 'Ctrl+B',
    registerAccelerator: false,
  },
  {
    id: 'italic',
    label: 'Italic',
    menu: 'format',
    group: 'text',
    accelerator: 'Ctrl+I',
    registerAccelerator: false,
  },
  {
    id: 'strikethrough',
    label: 'Strikethrough',
    menu: 'format',
    group: 'text',
    accelerator: 'Ctrl+Shift+X',
    registerAccelerator: false,
  },
  {
    id: 'inline-code',
    label: 'Inline Code',
    menu: 'format',
    group: 'text',
    accelerator: 'Ctrl+E',
    registerAccelerator: false,
  },
  {
    id: 'link',
    label: 'Link',
    menu: 'format',
    group: 'insert',
    accelerator: 'Ctrl+K',
    registerAccelerator: false,
  },
  { id: 'image', label: 'Image', menu: 'format', group: 'insert' },
  { id: 'table', label: 'Table', menu: 'format', group: 'insert' },
  { id: 'code-block', label: 'Code Block', menu: 'format', group: 'insert' },
  { id: 'math-block', label: 'Formula', menu: 'format', group: 'insert' },
  { id: 'rule', label: 'Horizontal Rule', menu: 'format', group: 'insert' },
  {
    id: 'heading-1',
    label: 'Heading 1',
    menu: 'format',
    group: 'block',
    submenu: 'Heading',
    accelerator: 'Ctrl+1',
    registerAccelerator: false,
  },
  {
    id: 'heading-2',
    label: 'Heading 2',
    menu: 'format',
    group: 'block',
    submenu: 'Heading',
    accelerator: 'Ctrl+2',
    registerAccelerator: false,
  },
  {
    id: 'heading-3',
    label: 'Heading 3',
    menu: 'format',
    group: 'block',
    submenu: 'Heading',
    accelerator: 'Ctrl+3',
    registerAccelerator: false,
  },
  {
    id: 'heading-4',
    label: 'Heading 4',
    menu: 'format',
    group: 'block',
    submenu: 'Heading',
    accelerator: 'Ctrl+4',
    registerAccelerator: false,
  },
  {
    id: 'heading-5',
    label: 'Heading 5',
    menu: 'format',
    group: 'block',
    submenu: 'Heading',
    accelerator: 'Ctrl+5',
    registerAccelerator: false,
  },
  {
    id: 'heading-6',
    label: 'Heading 6',
    menu: 'format',
    group: 'block',
    submenu: 'Heading',
    accelerator: 'Ctrl+6',
    registerAccelerator: false,
  },
  {
    id: 'paragraph',
    label: 'Paragraph',
    menu: 'format',
    group: 'block',
    submenu: 'Heading',
    accelerator: 'Ctrl+0',
    registerAccelerator: false,
  },
  {
    id: 'quote',
    label: 'Quote',
    menu: 'format',
    group: 'block',
    accelerator: 'Ctrl+Shift+.',
    registerAccelerator: false,
  },
  {
    id: 'bullet-list',
    label: 'Bullet List',
    menu: 'format',
    group: 'list',
    accelerator: 'Ctrl+Shift+8',
    registerAccelerator: false,
  },
  {
    id: 'numbered-list',
    label: 'Numbered List',
    menu: 'format',
    group: 'list',
    accelerator: 'Ctrl+Shift+7',
    registerAccelerator: false,
  },
  {
    id: 'task-list',
    label: 'Task List',
    menu: 'format',
    group: 'list',
    accelerator: 'Ctrl+Shift+9',
    registerAccelerator: false,
  },
  { id: 'toggle-task-done', label: 'Toggle Task Done', menu: 'format', group: 'list' },
  { id: 'format-table', label: 'Align Table', menu: 'format', group: 'tidy' },
  {
    id: 'command-palette',
    label: 'Command Palette…',
    menu: 'view',
    group: 'palette',
    accelerator: 'Ctrl+Shift+P',
  },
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
    id: 'show-outline',
    label: 'Outline',
    menu: 'view',
    group: 'sidebar',
    accelerator: 'Ctrl+Shift+O',
  },
  {
    id: 'toggle-wrap',
    label: 'Wrap Long Lines',
    menu: 'view',
    group: 'editor',
    accelerator: 'Alt+Z',
  },
  { id: 'go-back', label: 'Back', menu: 'go', group: 'history', accelerator: 'Ctrl+Alt+-' },
  { id: 'go-forward', label: 'Forward', menu: 'go', group: 'history', accelerator: 'Ctrl+Shift+-' },
  { id: 'next-tab', label: 'Next Tab', menu: 'go', group: 'tabs', accelerator: 'Ctrl+PageDown' },
  {
    id: 'previous-tab',
    label: 'Previous Tab',
    menu: 'go',
    group: 'tabs',
    accelerator: 'Ctrl+PageUp',
  },
  { id: 'quick-open', label: 'Go to File…', menu: 'go', group: 'file', accelerator: 'Ctrl+P' },
  { id: 'go-to-line', label: 'Go to Line…', menu: 'go', group: 'line', accelerator: 'Ctrl+G' },
] as const satisfies readonly CommandSpec[]

export type MenuCommand = (typeof COMMANDS)[number]['id']
/** Commands that write Markdown. They need an open Markdown document that may be edited. */
export type FormatCommand = Extract<(typeof COMMANDS)[number], { menu: 'format' }>['id']

export const FORMAT_COMMANDS = (COMMANDS as readonly CommandSpec[]).filter(
  (command): command is CommandSpec & { readonly id: FormatCommand } => command.menu === 'format',
)

export function commandById(id: MenuCommand): CommandSpec {
  return COMMANDS.find((command) => command.id === id)!
}
