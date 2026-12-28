import { createDfaModel } from '@/kit/dfa'

export type Column = 'files' | 'source' | 'preview'

export type DialogKind =
  | 'new-file'
  | 'rename'
  | 'quick-open'
  | 'command-palette'
  | 'settings'
  | 'new-shared'
  | 'share'
  | 'sign-in'
  | 'account'
  | 'delete-account'
  | 'server'
  | 'delete-shared'
  | 'trash'

export interface Dialog {
  readonly kind: DialogKind
  /** The file it is about, if any. */
  readonly path: string | null
  /** A submit is in flight. */
  readonly busy: boolean
  /** Why the last submit failed. */
  readonly error: string | null
}

export interface Columns {
  readonly files: boolean
  readonly source: boolean
  readonly preview: boolean
}

/** What the files column shows. */
export type SidebarView = 'files' | 'search' | 'outline'

/** The window's arrangement: which columns show, what is in the first, and which dialog is up. */
export type Workbench =
  | { readonly tag: 'loading' }
  | {
      readonly tag: 'ready'
      readonly columns: Columns
      readonly sidebar: SidebarView
      readonly dialog: Dialog | null
    }

export const DEFAULT_COLUMNS: Columns = { files: true, source: true, preview: true }

/**
 *   loading ─► ready ─┐
 *                ▲    │ (any change of columns, sidebar or dialog)
 *                └────┘
 */
export const useWorkbench = createDfaModel<Workbench>(
  { tag: 'loading' },
  { loading: ['ready'], ready: ['ready'] },
)
