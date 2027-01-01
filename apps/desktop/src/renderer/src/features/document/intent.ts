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
  isOpen,
  isReadOnly,
  isRemoteOpen,
  useDocument,
  useTabs,
  type DocumentState,
  type OpenFiles,
  type LocalDocument,
  type RemoteOpen,
  type Tab,
} from './model'
import {
  documentRepository,
  type Binding,
  type DocumentRepository,
  type LocalSession,
  type RemoteSession,
  type SharedFile,
  type UserInfo,
} from './repository'

export interface DocumentDeps {
  readonly model: typeof useDocument
  readonly tabs: typeof useTabs
  readonly repository: DocumentRepository
  /** Who is editing and their token (null on servers without accounts); null when signed out. */
  readonly identity: () => { readonly username: string; readonly token: string | null } | null
  readonly preview: {
    /** `line` is the one to show at the top. */
    opened(kind: TextKind, text: string, line: number): void
    /** An image or a PDF, which the preview loads by itself. */
    fileOpened(path: string): void
    textChanged(text: string): void
    showLine(line: number): void
    /** The line at the top. */
    line(): number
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
    /** Another document is shown from now on, whose editor is yet to come. */
    detach(): void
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

/** Of people's cursors: the WolfRose accents. They are sent to everyone, whatever theme they have. */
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

/** A tab: what it shows, and the session that keeps it going, in the background too. */
interface Entry {
  readonly key: number
  state: Shown
  session: LocalSession | RemoteSession | null
  /** Another one each time something is loaded into the tab. What was asked for before is void. */
  load: number
  /** The saves that are under way. */
  write: Promise<unknown>
  /** What the document that was there before had to write. */
  released: Promise<unknown>
  cancelAutoSave: (() => void) | null
  unsubscribe: (() => void)[]
  /** Where its editor should put the cursor when it is shown. */
  place: Place | null
  /** Where the cursor was when another tab was shown, and what line was at the top. */
  cursor: number | null
  top: number
}

/** All that a tab can hold. */
type Shown = Exclude<DocumentState, { tag: 'empty' }>

const tabOf = ({ key, state }: Entry): Tab => ({
  key,
  ref: state.ref,
  title: state.title,
  kind: isOpen(state) ? state.kind : null,
  session: isOpen(state) ? state.session : null,
  dirty: state.tag === 'local' && state.dirty,
  readOnly: isReadOnly(state),
})

const sameTab = (a: Tab, b: Tab): boolean =>
  (Object.keys(a) as (keyof Tab)[]).every((name) => a[name] === b[name])

/** What a shared document holds that was made of the file `name`. A newer app may know more kinds. */
function sharedKind(name: string | null): TextKind {
  if (name === null) return 'markdown'
  const kind = fileKind(name)
  return isTextKind(kind) ? kind : 'text'
}

const localRef = (path: string) => ({ kind: 'local', path }) as const

export function createDocumentIntents(deps: DocumentDeps) {
  const { model, tabs, repository, preview, editor } = deps

  let entries: readonly Entry[] = []
  /** The one that is shown. */
  let active: Entry | null = null
  let counter = 0
  /** What closed documents still have to write, by which the same ones wait to be opened again. */
  const closing = new Set<{ readonly ref: DocRef; readonly done: Promise<unknown> }>()
  /** The latest first. */
  let opened: readonly DocRef[] = []
  /** Where `travel` is going, until it is there. */
  let destination: Stop | null = null
  const history = createHistory<Stop>((a, b) => a.line === b.line && same(a.ref, b.ref))

  const user = (): UserInfo => {
    const name = deps.identity()?.username ?? 'You'
    return { name, color: colorFor(name) }
  }

  const remember = (ref: DocRef) => {
    opened = [ref, ...opened.filter((other) => !same(ref, other))].slice(0, MAX_RECENT)
  }

  const entryOf = (ref: DocRef): Entry | null =>
    entries.find(({ state }) => same(state.ref, ref)) ?? null
  const entryAt = (key: number | undefined): Entry | null =>
    key === undefined ? active : (entries.find((entry) => entry.key === key) ?? null)

  /** Tells the tab bar, if anything it shows has changed. */
  const publish = (): void => {
    const { state, go } = tabs.getState()
    const before = state.tag === 'open' ? state.tabs : []
    const next = entries.map((entry) => {
      const [tab, old] = [tabOf(entry), before.find(({ key }) => key === entry.key)]
      return old && sameTab(old, tab) ? old : tab
    })
    if (!active) {
      if (state.tag !== 'none') go({ tag: 'none' })
      return
    }
    const unchanged = next.length === before.length && next.every((tab, i) => tab === before[i])
    if (state.tag === 'open' && state.active === active.key && unchanged) return
    go({ tag: 'open', tabs: next, active: active.key })
  }

  const set = (entry: Entry, next: Shown): void => {
    entry.state = next
    if (entry === active) model.getState().go(next)
    publish()
  }

  const showPreview = ({ state, session, top }: Entry): void => {
    if (session && isOpen(state)) preview.opened(state.kind, session.text(), top)
    else if (state.tag === 'viewed') preview.fileOpened(state.ref.path)
    // While something loads, the preview of what was there before is less of a flicker than none.
    else if (state.tag !== 'loading') preview.clear()
  }

  /** For when the tab, which is shown, is again. */
  const keepPlace = (entry: Entry): void => {
    entry.cursor = editor.line() ?? entry.cursor
    if (entry.session) entry.top = preview.line()
  }

  /** Another tab is about to be shown, or none. */
  const leaveActive = (): void => {
    if (!active) return
    keepPlace(active)
    if (deps.projectIsOpen()) void autoSave(active)
    editor.detach()
    active = null
  }

  /** Shows a tab. */
  const enter = (entry: Entry): void => {
    if (entry === active) return
    leaveActive()
    active = entry
    const { state } = entry
    model.getState().go({ tag: 'loading', ref: state.ref, title: state.title })
    if (state.tag !== 'loading') model.getState().go(state)
    if (isOpen(state) || state.tag === 'viewed') remember(state.ref)
    showPreview(entry)
    publish()
  }

  /** Ends what is in a tab. All of it starts now, as a window that is closing waits for nothing. */
  function release(entry: Entry, save = true): Promise<unknown> {
    const { session, state } = entry
    entry.load = ++counter
    entry.place = null
    entry.unsubscribe.forEach((stop) => stop())
    entry.unsubscribe = []
    if (save && deps.projectIsOpen()) void autoSave(entry)
    else stopWaiting(entry)
    entry.session = null
    const done = Promise.all([entry.write, session?.close()])
    const mine = { ref: state.ref, done }
    closing.add(mine)
    return done.finally(() => closing.delete(mine))
  }

  function closeEntry(entry: Entry, save = true): Promise<unknown> {
    const at = entries.indexOf(entry)
    if (at < 0) return Promise.resolve()
    const wasActive = entry === active
    if (wasActive) leavePlace()
    const released = release(entry, save)
    entries = entries.filter((other) => other !== entry)
    if (wasActive) {
      const next = entries[at] ?? entries.at(-1)
      active = null
      editor.detach()
      if (next) enter(next)
      else {
        preview.clear()
        model.getState().go({ tag: 'empty' })
      }
    }
    publish()
    return released
  }

  const newEntry = (ref: DocRef, title: string): Entry => ({
    key: ++counter,
    state: { tag: 'loading', ref, title },
    ...{ session: null, load: 0, cancelAutoSave: null, unsubscribe: [] },
    ...{ write: Promise.resolve(), released: Promise.resolve() },
    ...{ place: null, cursor: null, top: 1 },
  })

  /** The tab for `ref`, shown from now on, if it has to be loaded; null if it was there already. */
  function take(ref: DocRef, title: string, at: Place | undefined): Entry | null {
    const known = entryOf(ref)
    if (known && known.state.tag !== 'failed' && known.state.tag !== 'closed') {
      // Its editor may be yet to come: then it takes the place itself.
      if (at && known === active && editor.line() !== null) show(at)
      else if (known.state.tag !== 'viewed') known.place = at ?? known.place
      enter(known)
      return null
    }
    const entry = known ?? newEntry(ref, title)
    if (known) {
      void release(known)
      Object.assign(known, { cursor: null, top: 1 })
    } else {
      const next = active ? entries.indexOf(active) + 1 : entries.length
      entries = [...entries.slice(0, next), entry, ...entries.slice(next)]
    }
    entry.place = at ?? null
    if (known) set(entry, { tag: 'loading', ref, title })
    enter(entry)
    return entry
  }

  /** Opens a session in a tab, unless something else happens to that before. */
  async function begin<S extends LocalSession | RemoteSession>(
    entry: Entry,
    ref: DocRef,
    title: string,
    open: () => Promise<S>,
  ): Promise<S | null> {
    const load = (entry.load = ++counter)
    set(entry, { tag: 'loading', ref, title })
    const pending = [...closing].filter((other) => same(other.ref, ref)).map(({ done }) => done)
    let session: S
    try {
      if (pending.length > 0) await Promise.allSettled(pending)
      if (load !== entry.load) return null
      session = await open()
    } catch (error) {
      if (load !== entry.load) return null
      set(entry, { tag: 'failed', ref, title, reason: message(error) })
      if (entry === active) showPreview(entry)
      return null
    }
    if (load !== entry.load) {
      await session.close()
      return null
    }
    entry.session = session
    remember(ref)
    return session
  }

  const updateRemote = (entry: Entry, update: (doc: RemoteOpen) => Shown | null): void => {
    if (!isRemoteOpen(entry.state)) return
    const next = update(entry.state)
    if (next) set(entry, next)
  }

  /** Runs `write` with the file marked as being saved. Its answer is what changes after it. */
  async function saving(
    entry: Entry,
    write: (session: LocalSession) => Promise<Partial<LocalDocument>>,
  ): Promise<void> {
    const { state, session } = entry
    if (state.tag !== 'local' || state.saving || session?.kind !== 'local') return
    set(entry, { ...state, saving: true, error: null })
    const change = await write(session).catch((error: unknown) => ({
      error: `Not saved: ${message(error)}`,
    }))
    const after = entry.state
    if (after.tag !== 'local' || after.session !== state.session) return
    set(entry, { ...after, ...change, saving: false, dirty: session.isDirty() })
  }

  const stopWaiting = (entry: Entry): void => {
    entry.cancelAutoSave?.()
    entry.cancelAutoSave = null
  }

  /** Saves what is not saved, if that is wanted, but not over a change on disk: see `diskChanged`. */
  async function autoSave(entry: Entry): Promise<void> {
    stopWaiting(entry)
    const { state } = entry
    if (deps.autoSave() === 'off' || state.tag !== 'local') return
    if (!state.dirty || state.diskChanged || state.saving) return
    await writing(
      entry,
      saving(entry, async (session) => ({ diskChanged: !(await session.saveUnchanged()) })),
    )
  }

  /** `work` writes the file, so it must not be moved or read before that is done. */
  const writing = async (entry: Entry, work: Promise<void>): Promise<void> => {
    entry.write = Promise.all([entry.write, work])
    await work
  }

  const autoSaveSoon = (entry: Entry): void => {
    stopWaiting(entry)
    entry.cancelAutoSave = deps.schedule(() => {
      if (entry.state.tag === 'local' && entry.state.saving) autoSaveSoon(entry)
      else if (deps.projectIsOpen()) void autoSave(entry)
    }, AUTO_SAVE_DELAY_MS)
  }

  async function loadLocal(entry: Entry, path: string): Promise<void> {
    const file = { ref: localRef(path), title: fileName(path) }
    const kind = fileKind(path) ?? 'markdown'
    if (!isTextKind(kind)) {
      entry.place = null
      set(entry, { tag: 'loading', ...file })
      set(entry, { tag: 'viewed', ...file })
      if (entry === active) showPreview(entry)
      return remember(file.ref)
    }
    const session = await begin(entry, file.ref, file.title, () =>
      repository.openLocal(path, user()),
    )
    if (!session) return
    set(entry, {
      ...{ tag: 'local', session: entry.load, ...file, kind },
      ...{ dirty: session.isDirty(), saving: false, diskChanged: false, error: null },
    })
    if (entry === active) showPreview(entry)
    entry.unsubscribe.push(
      session.onTextChange((text) => {
        if (entry === active) preview.textChanged(text)
        const now = entry.state
        const dirty = session.isDirty()
        if (now.tag === 'local' && now.dirty !== dirty) set(entry, { ...now, dirty })
        if (deps.autoSave() === 'delay') autoSaveSoon(entry)
      }),
    )
  }

  /**
   * Ends what is in a tab, which shows that `next` is on its way. Returns what loads a file there,
   * at the line where it was, unless the tab is closed or used for something else by then.
   */
  function interrupt(entry: Entry, next: Pick<Shown, 'ref' | 'title'>, save = true) {
    if (entry === active) keepPlace(entry)
    const line = entry.place?.line ?? entry.cursor
    entry.released = release(entry, save)
    const { load } = entry
    set(entry, { tag: 'loading', ...next })
    return async (path: string): Promise<void> => {
      if (load !== entry.load) return
      entry.place = line === null ? null : { line }
      await loadLocal(entry, path)
    }
  }

  async function showLocal(path: string, at?: Place): Promise<void> {
    const entry = take(localRef(path), fileName(path), at)
    if (entry) await loadLocal(entry, path)
  }

  async function showRemote(
    docId: string,
    title: string,
    role: Role,
    { seed, at }: { seed?: SharedFile | undefined; at?: Place } = {},
  ): Promise<void> {
    const ref = { kind: 'remote', docId } as const
    const entry = take(ref, title, at)
    if (!entry) return
    const identity = deps.identity()
    const session = await begin(entry, ref, title, async () => {
      if (!identity) throw new Error('Sign in to open shared documents.')
      return repository.openRemote(docId, identity.token, user())
    })
    if (!session) return
    const kind = () => sharedKind(session.fileName())
    const doc = { session: entry.load, ref, title, kind: kind(), role, peers: [] }
    set(entry, { tag: 'connecting', ...doc })
    if (entry === active) showPreview(entry)
    let seedPending = seed !== undefined && role !== 'viewer'

    entry.unsubscribe.push(
      session.onTextChange((text) => {
        if (entry === active) preview.textChanged(text)
      }),
      session.onSynced(() => {
        if (seedPending) {
          seedPending = false
          if (session.text() === '') session.fill(seed!)
        }
        updateRemote(entry, (now) => (now.tag === 'synced' ? null : { ...now, tag: 'synced' }))
      }),
      session.onFileName(() => {
        updateRemote(entry, (now) => ({ ...now, kind: kind() }))
        if (entry === active) showPreview(entry)
      }),
      session.onStatus((status) => {
        if (status === 'disconnected') {
          updateRemote(entry, (now) => (now.tag === 'offline' ? null : { ...now, tag: 'offline' }))
        }
      }),
      session.onPeers((peers) => updateRemote(entry, (now) => ({ ...now, peers }))),
      // A role change reconnects the socket; the new ticket brings the new role (e.g. read-only lifted).
      session.onRole((next) =>
        updateRemote(entry, (now) => (now.role === next ? null : { ...now, role: next })),
      ),
      session.onClosed((code, reason) => {
        if (code === CollabCloseCode.unauthenticated) deps.sessionRejected()
        updateRemote(entry, (now) => ({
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

  /** The place in the shown document, or in the one on its way; null while there is none. */
  const here = (): Stop | null => {
    if (!active) return null
    if (destination && same(active.state.ref, destination.ref)) return destination
    const now = active.state
    const line = editor.line() ?? active.place?.line ?? active.cursor ?? 1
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

  const isShown = (ref: DocRef): boolean =>
    active !== null && same(active.state.ref, ref) && active.state.tag !== 'loading'

  const save = (entry: Entry) =>
    writing(
      entry,
      saving(entry, async (session) => {
        await session.save()
        return { diskChanged: false }
      }),
    )

  const closeWhere = async (fits: (ref: DocRef) => boolean): Promise<void> => {
    const leaving = entries.filter(({ state }) => fits(state.ref))
    // The shown one last, or others would be shown for a moment.
    const inOrder = [...leaving.filter((entry) => entry !== active), active]
    await Promise.all(inOrder.map((entry) => entry && leaving.includes(entry) && closeEntry(entry)))
  }

  return {
    /** Opens a file of the project, with the cursor at `at`. */
    async openLocal(path: string, at?: Place): Promise<void> {
      if (at || !isShown(localRef(path))) leavePlace()
      await showLocal(path, at)
    },

    /**
     * Opens a server document. With `seed`, an empty document is made out of that file once
     * the first sync has shown it really is empty (used to publish a local file).
     */
    async openRemote(docId: string, title: string, role: Role, seed?: SharedFile): Promise<void> {
      if (!isShown({ kind: 'remote', docId })) leavePlace()
      await showRemote(docId, title, role, { seed })
    },

    /** The files that are open, and which of them was shown last. */
    openFiles(): OpenFiles {
      const paths = entries.flatMap(({ state: { ref } }) => (ref.kind === 'local' ? ref.path : []))
      const shown = opened.find((ref) => ref.kind === 'local' && paths.includes(ref.path))
      return { paths, shown: shown?.kind === 'local' ? shown.path : null }
    },

    /** Opens files as `openFiles` found them. */
    async reopen({ paths, shown }: OpenFiles): Promise<void> {
      const added = paths.map((path) => ({ path, entry: newEntry(localRef(path), fileName(path)) }))
      entries = [...entries, ...added.map(({ entry }) => entry)]
      const first = added.find(({ path }) => path === shown) ?? added.at(-1)
      if (first) enter(first.entry)
      await Promise.all(added.map(({ path, entry }) => loadLocal(entry, path)))
    },

    /** Shows the tab `key`. */
    activate(key: number): void {
      const entry = entryAt(key)
      if (!entry || entry === active) return
      leavePlace()
      enter(entry)
    },

    /** Shows the next tab (1) or the one before (-1), in a circle. */
    cycle(step: 1 | -1): void {
      if (!active) return
      const next = entries.at((entries.indexOf(active) + step) % entries.length)!
      this.activate(next.key)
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
      if (active) await save(active)
    },

    /**
     * Saves the text to a file the user picks, and goes on with that one at the same line. `moved`
     * hears of the project main has open then, before the new file is opened.
     */
    async saveAs(moved: (project: ProjectInfo) => void): Promise<void> {
      const entry = active
      const session = entry?.session
      if (!entry || !session) return
      const text = session.text()
      let saved = null as OpenedFile | null
      await saving(entry, async (session) => {
        saved = await session.saveAs()
        return {}
      })
      if (!saved || entry.session !== session) return
      const { path, project } = saved
      if (entry.state.ref.kind === 'local' && path === entry.state.ref.path) return save(entry)
      const latest = session.text()
      moved(project)
      // Its edits were to the text that has just been replaced.
      const replaced = entryOf(localRef(path))
      if (replaced) void closeEntry(replaced, false)
      const goOn = interrupt(entry, { ref: localRef(path), title: fileName(path) }, false)
      await goOn(path)
      // The dialog should not let anything be typed meanwhile. If it did, don't lose it.
      if (latest !== text && entry.state.tag === 'local' && entry.state.ref.path === path) {
        entry.session?.replaceText(latest)
      }
    },

    /**
     * Runs `move`, which gives the file `from` the path `to`. If it is open it is closed meanwhile,
     * and goes on in its tab at the same line: at `to`, or where it was if that fails.
     */
    async whileMoving(from: string, to: string, move: () => Promise<void>): Promise<void> {
      const entry = entryOf(localRef(from))
      if (!entry) return move()
      const goOn = interrupt(entry, { ref: localRef(from), title: fileName(from) })
      await entry.released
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
      const entry = active
      const session = entry?.session
      if (!entry || session?.kind !== 'local') return
      const disk = await session.readDisk().catch((error: unknown) => {
        const after = entry.state
        if (entry.session === session && after.tag === 'local') {
          set(entry, { ...after, error: `Not reverted: ${message(error)}` })
        }
        return null
      })
      if (disk === null || entry.session !== session) return
      if (entry === active) editor.keepLine(() => session.revert(disk))
      else session.revert(disk)
      const after = entry.state
      if (after.tag === 'local') {
        set(entry, { ...after, dirty: false, diskChanged: false, error: null })
      }
    },

    /** Writes the drafts now, not after the usual delay, and the files if they are saved without asking. */
    async flush(): Promise<void> {
      await Promise.all(entries.flatMap((entry) => [autoSave(entry), entry.session?.flush()]))
    },

    /** The focus left the editor of the tab `key`, or the window. */
    async focusLeft(key?: number): Promise<void> {
      const entry = entryAt(key)
      if (!entry || deps.autoSave() !== 'blur' || !deps.projectIsOpen()) return
      await autoSave(entry)
    },

    /** Whether there is anywhere to go back or forward to. */
    places(): { readonly back: boolean; readonly forward: boolean } {
      const at = here()
      return { back: history.leads('back', at), forward: history.leads('forward', at) }
    },

    /** Where the editor that is shown now, in the tab `key`, should put the cursor, if anywhere. */
    takePlace(key?: number): Place | null {
      const entry = entryAt(key)
      const place = entry?.place ?? null
      if (entry) entry.place = null
      return place
    },

    /** A file in the project changed on disk (possibly by our own save). */
    async fileChangedOnDisk(path: string): Promise<void> {
      const entry = entryOf(localRef(path))
      const session = entry?.session
      if (!entry || session?.kind !== 'local') return
      const disk = await session.readDisk().catch(() => null)
      if (disk === null || disk === session.baseText() || entry.session !== session) return
      const after = entry.state
      if (after.tag !== 'local') return
      if (!after.dirty) {
        session.reload(disk)
        set(entry, { ...after, dirty: false, diskChanged: false })
      } else {
        set(entry, { ...after, diskChanged: true })
      }
    },

    /** Closes the shown tab. */
    async close(): Promise<void> {
      if (active) await closeEntry(active)
    },

    async closeTab(key: number): Promise<void> {
      const entry = entryAt(key)
      if (entry) await closeEntry(entry)
    },

    /** Closes the tab with that document. False if there is none. */
    async closeDocument(ref: DocRef): Promise<boolean> {
      const entry = entryOf(ref)
      if (entry) await closeEntry(entry)
      return entry !== null
    },

    closeAll: () => closeWhere(() => true),

    /** Closes the documents of the server. */
    closeShared: () => closeWhere((ref) => ref.kind === 'remote'),

    /** Closes the files of the project and forgets those that were open: their paths mean others now. */
    async leaveProject(): Promise<void> {
      const closed = closeWhere((ref) => ref.kind === 'local')
      history.update((stop) => (stop.ref.kind === 'local' ? null : stop))
      opened = opened.filter((ref) => ref.kind !== 'local')
      await closed
    },

    /** The file `from` is at `to` now, so that is where to go back to. */
    renamed(from: string, to: string): void {
      const [old, ref] = [localRef(from), localRef(to)]
      history.update((stop) => (same(stop.ref, old) ? { ref, line: stop.line } : stop))
      opened = opened.map((other) => (same(other, old) ? ref : other))
    },

    /** What was opened last in this window, the latest first. */
    recentlyOpened(): readonly DocRef[] {
      return opened
    },

    /** What the editor of the tab `key` binds to, or of the shown one; null if it has no text. */
    binding(key?: number): Binding | null {
      return entryAt(key)?.session?.binding ?? null
    },

    /** The files that are not saved, as they are on screen. */
    unsavedTexts(): OpenText[] {
      return entries.flatMap(({ state, session }) =>
        state.tag === 'local' && state.dirty && session
          ? [{ path: state.ref.path, content: session.text() }]
          : [],
      )
    },

    /** The text of the open document (e.g. to publish it). */
    text(): string | null {
      return active?.session?.text() ?? null
    },
  }
}

export type { SharedFile }
export type DocumentIntents = ReturnType<typeof createDocumentIntents>

export const documentIntents = createDocumentIntents({
  model: useDocument,
  tabs: useTabs,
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
    detach: () => editorIntents.detach(),
  },
  sessionRejected: () => void accountIntents.sessionRejected(),
  autoSave: () => useSettings.getState().state.settings.autoSave,
  projectIsOpen: () => useProject.getState().state.tag === 'open',
  schedule,
})
