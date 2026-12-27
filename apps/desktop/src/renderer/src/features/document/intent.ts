import {
  CollabCloseCode,
  fileKind,
  isTextKind,
  type DocRef,
  type OpenedFile,
  type OpenText,
  type ProjectInfo,
  type Role,
  type TextKind,
} from '@co-write/shared'
import { accountIntents } from '@/features/account/intent'
import { useAccount } from '@/features/account/model'
import { editorIntents } from '@/features/editor/intent'
import { useEditor } from '@/features/editor/model'
import { previewIntents } from '@/features/preview/intent'
import { useProject } from '@/features/project/model'
import { useSettings } from '@/features/settings/model'
import { workbenchIntents } from '@/features/workbench/intent'
import type { Place } from '@/kit/editor-handle'
import { message } from '@/kit/errors'
import { createHistory } from '@/kit/history'
import { fileName } from '@/kit/links'
import { schedule, type Schedule } from '@/kit/schedule'
import type { Settings } from '@/kit/settings'
import {
  isRemoteOpen,
  localPath,
  useDocument,
  type DocumentState,
  type LocalDocument,
  type RemoteDocument,
  type RemoteOpen,
} from './model'
import {
  documentRepository,
  type Binding,
  type DocumentRepository,
  type LocalSession,
  type RemoteSession,
  type UserInfo,
} from './repository'

export interface DocumentDeps {
  readonly model: typeof useDocument
  readonly repository: DocumentRepository
  /** Who is editing and their token (null on servers without accounts); null when signed out. */
  readonly identity: () => { readonly username: string; readonly token: string | null } | null
  readonly preview: {
    opened(kind: TextKind, text: string): void
    /** An image or a PDF, which the preview loads by itself. */
    fileOpened(path: string): void
    textChanged(text: string): void
    showLine(line: number): void
    clear(): void
  }
  readonly editor: {
    /** The line of the cursor; null without an editor. */
    line(): number | null
    /** Whether the source column shows. */
    shows(): boolean
    reveal(place: Place): void
    /** Without scrolling there or taking the focus. */
    placeCursor(line: number): void
    /** Runs something that replaces the text, without moving the cursor to another line. */
    keepLine(change: () => void): void
  }
  /** When to save without being asked. */
  readonly autoSave: () => Settings['autoSave']
  /** False while the project is being replaced: main may have another one by then. */
  readonly projectIsOpen: () => boolean
  readonly schedule: Schedule
  /** Called when the server says the session token is no longer valid. */
  readonly sessionRejected: () => void
}

/** Peer colours: the WolfRose accents, so cursors read well on the editor background. */
const COLORS = ['#FFB0CB', '#5EA9C8', '#E7AF55', '#A8E6B0', '#C4A7E7', '#85C3CE', '#F1A59C']

export function colorFor(name: string): string {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0
  return COLORS[Math.abs(hash) % COLORS.length]!
}

const CLOSE_REASONS: Record<number, string> = {
  [CollabCloseCode.unauthenticated]: 'Your session expired. Sign in again to keep editing.',
  [CollabCloseCode.forbidden]: 'You no longer have access to this document.',
  [CollabCloseCode.notFound]: 'This document no longer exists on the server.',
}

const MAX_RECENT = 50
const AUTO_SAVE_DELAY_MS = 1000

/** A place in a document, with what it takes to open that again. */
type Stop = { readonly line: number } & (
  | { readonly ref: Extract<DocRef, { kind: 'local' }> }
  | {
      readonly ref: Extract<DocRef, { kind: 'remote' }>
      readonly title: string
      readonly role: Role
    }
)

const same = (a: DocRef, b: DocRef): boolean =>
  a.kind === 'local'
    ? b.kind === 'local' && a.path === b.path
    : b.kind === 'remote' && a.docId === b.docId

export function createDocumentIntents(deps: DocumentDeps) {
  const { model, repository, preview, editor } = deps
  const go = (next: DocumentState) => model.getState().go(next)
  const state = () => model.getState().state

  let current: LocalSession | RemoteSession | null = null
  let unsubscribe: (() => void)[] = []
  let sessionCounter = 0
  let cancelAutoSave: (() => void) | null = null
  /** The latest first. */
  let opened: readonly DocRef[] = []
  /** Where `travel` is going, until it is there. */
  let destination: Stop | null = null
  const history = createHistory<Stop>((a, b) => a.line === b.line && same(a.ref, b.ref))
  /** Where the editor of the document that is opening should start. */
  let place: Place | null = null

  const user = (): UserInfo => {
    const name = deps.identity()?.username ?? 'You'
    return { name, color: colorFor(name) }
  }

  const remember = (ref: DocRef) => {
    opened = [ref, ...opened.filter((other) => !same(ref, other))].slice(0, MAX_RECENT)
  }

  async function closeCurrent(): Promise<void> {
    place = null
    unsubscribe.forEach((stop) => stop())
    unsubscribe = []
    const closing = current
    // Both start now, as a window that is closing waits for nothing.
    const saved = deps.projectIsOpen() ? autoSave() : stopWaiting()
    current = null
    await Promise.all([saved, closing?.close()])
  }

  /** Runs `open` unless another open started meanwhile; a stale session is closed again. */
  async function begin<S extends LocalSession | RemoteSession>(
    loading: Extract<DocumentState, { tag: 'loading' }>,
    kind: TextKind,
    open: () => Promise<S>,
  ): Promise<{ session: S; id: number } | null> {
    const id = ++sessionCounter
    await closeCurrent()
    if (id !== sessionCounter) return null
    go(loading)
    let session: S
    try {
      session = await open()
    } catch (error) {
      if (id === sessionCounter) go({ ...loading, tag: 'failed', reason: message(error) })
      return null
    }
    if (id !== sessionCounter) {
      await session.close()
      return null
    }
    current = session
    remember(loading.ref)
    preview.opened(kind, session.text())
    return { session, id }
  }

  function updateRemote(update: (doc: RemoteOpen) => DocumentState | null) {
    const now = state()
    if (!isRemoteOpen(now)) return
    const next = update(now)
    if (next) go(next)
  }

  /** Runs `write` with the open file marked as being saved. Its answer is what changes after it. */
  async function saving(
    write: (session: LocalSession) => Promise<Partial<LocalDocument>>,
  ): Promise<void> {
    const now = state()
    if (now.tag !== 'local' || now.saving || current?.kind !== 'local') return
    const session = current
    go({ ...now, saving: true, error: null })
    const change = await write(session).catch((error: unknown) => ({
      error: `Not saved: ${message(error)}`,
    }))
    const after = state()
    if (after.tag !== 'local' || after.session !== now.session) return
    go({ ...after, ...change, saving: false, dirty: session.isDirty() })
  }

  const stopWaiting = (): void => {
    cancelAutoSave?.()
    cancelAutoSave = null
  }

  /** Saves what is not saved, if that is wanted, but not over a change on disk: see `diskChanged`. */
  async function autoSave(): Promise<void> {
    stopWaiting()
    const now = state()
    if (deps.autoSave() === 'off' || now.tag !== 'local' || !now.dirty || now.diskChanged) return
    await saving(async (session) => ({ diskChanged: !(await session.saveUnchanged()) }))
  }

  const autoSaveSoon = (): void => {
    stopWaiting()
    cancelAutoSave = deps.schedule(() => {
      const now = state()
      if (now.tag === 'local' && now.saving) autoSaveSoon()
      else if (deps.projectIsOpen()) void autoSave()
    }, AUTO_SAVE_DELAY_MS)
  }

  async function closeDocument(): Promise<void> {
    sessionCounter++
    await closeCurrent()
    preview.clear()
    if (state().tag !== 'empty') go({ tag: 'empty' })
  }

  async function openViewed(path: string): Promise<void> {
    const id = ++sessionCounter
    await closeCurrent()
    if (id !== sessionCounter) return
    const file = { ref: { kind: 'local' as const, path }, title: fileName(path) }
    go({ tag: 'loading', ...file })
    preview.fileOpened(path)
    remember(file.ref)
    go({ tag: 'viewed', ...file })
  }

  async function showLocal(path: string, at?: Place): Promise<void> {
    if (isShown({ kind: 'local', path })) {
      if (at) show(at)
      return
    }
    const kind = fileKind(path) ?? 'markdown'
    if (!isTextKind(kind)) return openViewed(path)
    const ref = { kind: 'local' as const, path }
    const opened = await begin({ tag: 'loading', ref, title: fileName(path) }, kind, () =>
      repository.openLocal(path, user()),
    )
    if (!opened) return
    const { session, id } = opened
    place = at ?? null
    go({
      tag: 'local',
      session: id,
      ref,
      title: fileName(path),
      kind,
      dirty: session.isDirty(),
      saving: false,
      diskChanged: false,
      error: null,
    })
    unsubscribe.push(
      session.onTextChange((text) => {
        preview.textChanged(text)
        const now = state()
        const dirty = session.isDirty()
        if (now.tag === 'local' && now.dirty !== dirty) go({ ...now, dirty })
        if (deps.autoSave() === 'delay') autoSaveSoon()
      }),
    )
  }

  async function showRemote(
    docId: string,
    title: string,
    role: Role,
    { seed, at }: { seed?: string | undefined; at?: Place } = {},
  ): Promise<void> {
    if (isShown({ kind: 'remote', docId })) {
      if (at) show(at)
      return
    }
    const ref = { kind: 'remote' as const, docId }
    const identity = deps.identity()
    const opened = await begin({ tag: 'loading', ref, title }, 'markdown', async () => {
      if (!identity) throw new Error('Sign in to open shared documents.')
      return repository.openRemote(docId, identity.token, user())
    })
    if (!opened) return
    const { session, id } = opened
    place = at ?? null
    const doc: RemoteDocument = { session: id, ref, title, role, peers: [] }
    go({ tag: 'connecting', ...doc })
    let seedPending = seed !== undefined && role !== 'viewer'

    unsubscribe.push(
      session.onTextChange((text) => preview.textChanged(text)),
      session.onSynced(() => {
        if (seedPending) {
          seedPending = false
          if (session.text() === '') session.replaceText(seed!)
        }
        updateRemote((now) => (now.tag === 'synced' ? null : { ...now, tag: 'synced' }))
      }),
      session.onStatus((status) => {
        if (status === 'disconnected') {
          updateRemote((now) => (now.tag === 'offline' ? null : { ...now, tag: 'offline' }))
        }
      }),
      session.onPeers((peers) => updateRemote((now) => ({ ...now, peers }))),
      // A role change reconnects the socket; the new ticket brings the new role (e.g. read-only lifted).
      session.onRole((next) =>
        updateRemote((now) => (now.role === next ? null : { ...now, role: next })),
      ),
      session.onClosed((code, reason) => {
        if (code === CollabCloseCode.unauthenticated) deps.sessionRejected()
        updateRemote((now) => ({
          tag: 'closed',
          ref: now.ref,
          title: now.title,
          reason: CLOSE_REASONS[code] ?? (reason || 'The server closed this document.'),
        }))
      }),
    )
  }

  /** Shows a place of the open document in the source, or in the preview if there is only that. */
  const show = (at: Place): void => {
    if (editor.shows()) return editor.reveal(at)
    editor.placeCursor(at.line)
    preview.showLine(at.line)
  }

  /** Whether that document is open already. */
  const isShown = (ref: DocRef): boolean => {
    const now = state()
    return (isRemoteOpen(now) || now.tag === 'local' || now.tag === 'viewed') && same(now.ref, ref)
  }

  /** The place in the open document, or in the one on its way; null while there is none. */
  const here = (): Stop | null => {
    if (destination) return destination
    const now = state()
    const line = editor.line() ?? 1
    if (isRemoteOpen(now)) return { ref: now.ref, title: now.title, role: now.role, line }
    return now.tag === 'local' || now.tag === 'viewed' ? { ref: now.ref, line } : null
  }

  const leavePlace = (): void => {
    const stop = here()
    if (stop) history.leave(stop)
  }

  async function travel(direction: 'back' | 'forward'): Promise<void> {
    const stop = history[direction](here())
    if (!stop) return
    destination = stop
    const at = { line: stop.line }
    if ('role' in stop) await showRemote(stop.ref.docId, stop.title, stop.role, { at })
    else await showLocal(stop.ref.path, at)
    if (destination === stop) destination = null
  }

  return {
    /** Opens a file of the project, with the cursor at `at`. */
    async openLocal(path: string, at?: Place): Promise<void> {
      if (at || !isShown({ kind: 'local', path })) leavePlace()
      await showLocal(path, at)
    },

    /**
     * Opens a server document. With `seed`, an empty document is filled with that text once
     * the first sync has shown it really is empty (used to publish a local file).
     */
    async openRemote(docId: string, title: string, role: Role, seed?: string): Promise<void> {
      if (!isShown({ kind: 'remote', docId })) leavePlace()
      await showRemote(docId, title, role, { seed })
    },

    show,

    /** Shows another place of the open document, to come back from. */
    goTo(at: Place): void {
      leavePlace()
      show(at)
    },

    /** Remembers the place in the open document, before something else is shown of it. */
    leavePlace,

    back: () => travel('back'),
    forward: () => travel('forward'),

    async save(): Promise<void> {
      await saving(async (session) => {
        await session.save()
        return { diskChanged: false }
      })
    },

    /**
     * Saves the text to a file the user picks, and goes on with that one at the same line. `moved`
     * hears of the project main has open then, before the new file is opened.
     */
    async saveAs(moved: (project: ProjectInfo) => void): Promise<void> {
      const session = current
      const text = session?.text()
      let saved = null as OpenedFile | null
      await saving(async (session) => {
        saved = await session.saveAs()
        return {}
      })
      if (!saved || current !== session) return
      if (saved.path === localPath(state())) return this.save()
      const latest = session!.text()
      const line = editor.line()
      moved(saved.project)
      await showLocal(saved.path, line === null ? undefined : { line })
      // The dialog should not let anything be typed meanwhile. If it did, don't lose it.
      if (latest !== text && localPath(state()) === saved.path) current?.replaceText(latest)
    },

    /**
     * Keeps the open file closed while `move` gives it the path `to`, and goes on there at the same
     * line, or where it was if that fails. Unless another document is opened meanwhile.
     */
    async whileMoving(to: string, move: () => Promise<void>): Promise<void> {
      const from = localPath(state())
      const line = editor.line()
      await closeDocument()
      const id = sessionCounter
      const goOn = async (path: string | null) => {
        if (path === null || id !== sessionCounter) return
        await showLocal(path, line === null ? undefined : { line })
      }
      try {
        await move()
      } catch (error) {
        await goOn(from)
        throw error
      }
      await goOn(to)
    },

    /** Goes back to the file on disk. Undo brings the edits back. */
    async revert(): Promise<void> {
      const now = state()
      if (now.tag !== 'local' || current?.kind !== 'local') return
      const session = current
      const disk = await session.readDisk().catch((error: unknown) => {
        const after = state()
        if (current === session && after.tag === 'local') {
          go({ ...after, error: `Not reverted: ${message(error)}` })
        }
        return null
      })
      if (disk === null || current !== session) return
      editor.keepLine(() => session.revert(disk))
      const after = state()
      if (after.tag === 'local') go({ ...after, dirty: false, diskChanged: false, error: null })
    },

    /** Writes the draft now, not after the usual delay, and the file if it is saved without asking. */
    async flush(): Promise<void> {
      await Promise.all([autoSave(), current?.flush()])
    },

    /** The focus left the editor, or the window. */
    async focusLeft(): Promise<void> {
      if (deps.autoSave() === 'blur' && deps.projectIsOpen()) await autoSave()
    },

    /** Whether there is anywhere to go back or forward to. */
    places(): { readonly back: boolean; readonly forward: boolean } {
      const at = here()
      return { back: history.leads('back', at), forward: history.leads('forward', at) }
    },

    /** Where the editor that just opened should put the cursor, if anywhere. */
    takePlace(): Place | null {
      const taken = place
      place = null
      return taken
    },

    /** A file in the project changed on disk (possibly by our own save). */
    async fileChangedOnDisk(path: string): Promise<void> {
      const now = state()
      if (now.tag !== 'local' || now.ref.path !== path || current?.kind !== 'local') return
      const session = current
      const disk = await session.readDisk().catch(() => null)
      if (disk === null || disk === session.baseText() || current !== session) return
      const after = state()
      if (after.tag !== 'local') return
      if (!after.dirty) {
        session.reload(disk)
        go({ ...after, dirty: false, diskChanged: false })
      } else {
        go({ ...after, diskChanged: true })
      }
    },

    async close(): Promise<void> {
      leavePlace()
      await closeDocument()
    },

    /** Closes the open document and forgets the files that were: their paths mean others now. */
    async leaveProject(): Promise<void> {
      leavePlace()
      history.update((stop) => (stop.ref.kind === 'local' ? null : stop))
      opened = opened.filter((ref) => ref.kind !== 'local')
      await closeDocument()
    },

    /** The file `from` is at `to` now, so that is where to go back to. */
    renamed(from: string, to: string): void {
      const old = { kind: 'local', path: from } as const
      const ref = { kind: 'local', path: to } as const
      history.update((stop) => (same(stop.ref, old) ? { ref, line: stop.line } : stop))
      opened = opened.map((other) => (same(other, old) ? ref : other))
    },

    /** What was opened last in this window, the latest first. */
    recentlyOpened(): readonly DocRef[] {
      return opened
    },

    /** What the editor view binds to, or null when nothing is open. */
    binding(): Binding | null {
      return current?.binding ?? null
    },

    /** The files that are not saved, as they are on screen. */
    unsavedTexts(): OpenText[] {
      const now = state()
      if (now.tag !== 'local' || !now.dirty || !current) return []
      return [{ path: now.ref.path, content: current.text() }]
    },

    /** The text of the open document (e.g. to publish it). */
    text(): string | null {
      return current?.text() ?? null
    },
  }
}

export type DocumentIntents = ReturnType<typeof createDocumentIntents>

export const documentIntents = createDocumentIntents({
  model: useDocument,
  repository: documentRepository,
  identity: () => {
    const account = useAccount.getState().state
    return account.tag === 'signedIn' ? { username: account.username, token: account.token } : null
  },
  preview: previewIntents,
  editor: {
    line: () => {
      const state = useEditor.getState().state
      return state.tag === 'attached' ? state.line : null
    },
    shows: () => workbenchIntents.shows('source'),
    placeCursor: (line) => editorIntents.placeCursor(line),
    reveal: ({ line, match }) => editorIntents.revealLine(line, match),
    keepLine: (change) => editorIntents.keepLine(change),
  },
  sessionRejected: () => void accountIntents.sessionRejected(),
  autoSave: () => useSettings.getState().state.settings.autoSave,
  projectIsOpen: () => useProject.getState().state.tag === 'open',
  schedule,
})
