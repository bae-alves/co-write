import { fileKind, type DocRef, type FileKind, type Role, type TextKind } from '@co-write/shared'
import { createDfaModel } from '@/kit/dfa'

export interface PeerInfo {
  readonly clientId: number
  readonly name: string
  readonly color: string
}

interface Opened {
  /** Changes whenever a different document (or a fresh copy of the same one) is opened. */
  readonly session: number
  readonly title: string
  readonly kind: TextKind
}

export interface LocalDocument extends Opened {
  readonly ref: Extract<DocRef, { kind: 'local' }>
  readonly dirty: boolean
  readonly saving: boolean
  /** The file changed on disk while there were unsaved edits. */
  readonly diskChanged: boolean
  /** Why saving or reverting failed. */
  readonly error: string | null
}

/** An image or a PDF, which has no text: the preview shows it, and there is nothing to edit. */
export interface ViewedFile {
  readonly ref: Extract<DocRef, { kind: 'local' }>
  readonly title: string
}

export interface RemoteDocument extends Opened {
  readonly ref: Extract<DocRef, { kind: 'remote' }>
  readonly role: Role
  readonly peers: readonly PeerInfo[]
}

export type DocumentState =
  | { readonly tag: 'empty' }
  | { readonly tag: 'loading'; readonly ref: DocRef; readonly title: string }
  | ({ readonly tag: 'local' } & LocalDocument)
  | ({ readonly tag: 'viewed' } & ViewedFile)
  | ({ readonly tag: 'connecting' } & RemoteDocument)
  | ({ readonly tag: 'synced' } & RemoteDocument)
  | ({ readonly tag: 'offline' } & RemoteDocument)
  | {
      readonly tag: 'closed'
      readonly ref: DocRef
      readonly title: string
      readonly reason: string
    }
  | {
      readonly tag: 'failed'
      readonly ref: DocRef
      readonly title: string
      readonly reason: string
    }

export type RemoteOpen = Extract<DocumentState, { tag: 'connecting' | 'synced' | 'offline' }>
export type OpenDocument = Extract<DocumentState, { tag: 'local' }> | RemoteOpen

export const isRemoteOpen = (state: DocumentState): state is RemoteOpen =>
  state.tag === 'connecting' || state.tag === 'synced' || state.tag === 'offline'

export const isOpen = (state: DocumentState): state is OpenDocument =>
  state.tag === 'local' || isRemoteOpen(state)

/** The project file that is open or opening; null for shared documents and when there is none. */
export const localPath = (state: DocumentState): string | null =>
  'ref' in state && state.ref.kind === 'local' ? state.ref.path : null

/** What kind of file is open or opening; null if there is none. A shared one says so once it is open. */
export function kindOf(state: DocumentState): FileKind | null {
  if (!('ref' in state)) return null
  if (isRemoteOpen(state)) return state.kind
  return (state.ref.kind === 'local' && fileKind(state.ref.path)) || 'markdown'
}

/** Whether the open document may only be read: it is shared with this user as a viewer. */
export const isReadOnly = (state: DocumentState): boolean =>
  isRemoteOpen(state) && state.role === 'viewer'

/** Whether the open document is Markdown that may be edited. */
export const canFormat = (state: DocumentState): boolean =>
  isOpen(state) && !isReadOnly(state) && state.kind === 'markdown'

const leave = ['loading', 'empty'] as const

/**
 *   empty ─► loading ─► local ⟲
 *               │
 *               ├─► viewed
 *               ├─► connecting ─► synced ◄─► offline      (each ⟲ on peer / status updates)
 *               │        └──────────┴──────────┴─► closed  (server refused: auth, access, gone)
 *               └─► failed
 *   Every state can start loading another document or go back to empty.
 *   It is the document of the tab that is shown. Another tab may have come any distance before it is
 *   shown again: that goes through `loading`, too, which is why it leads everywhere.
 */
export const useDocument = createDfaModel<DocumentState>(
  { tag: 'empty' },
  {
    empty: ['loading'],
    loading: [
      ...['loading', 'local', 'viewed', 'connecting', 'synced', 'offline', 'closed'],
      ...['failed', 'empty'],
    ] as DocumentState['tag'][],
    local: ['local', ...leave],
    viewed: [...leave],
    connecting: ['connecting', 'synced', 'offline', 'closed', ...leave],
    synced: ['synced', 'offline', 'closed', ...leave],
    offline: ['offline', 'synced', 'closed', ...leave],
    closed: [...leave],
    failed: [...leave],
  },
)

/** An open document in the tab bar. */
export interface Tab {
  /** Its own as long as it is open, whatever the file is called. */
  readonly key: number
  readonly ref: DocRef
  readonly title: string
  /** What its editor has to know; null while there is no text to edit. */
  readonly kind: TextKind | null
  readonly session: number | null
  readonly dirty: boolean
  readonly readOnly: boolean
}

/** The files that are open, in the order of their tabs, and the one that was shown last. */
export interface OpenFiles {
  readonly paths: readonly string[]
  readonly shown: string | null
}

export type Tabs =
  | { readonly tag: 'none' }
  | {
      readonly tag: 'open'
      readonly tabs: readonly Tab[]
      /** The key of the one that is shown. */
      readonly active: number
    }

/** none ◄─► open ⟲ (another one shown, opened, closed or edited) */
export const useTabs = createDfaModel<Tabs>(
  { tag: 'none' },
  { none: ['open'], open: ['open', 'none'] },
)
