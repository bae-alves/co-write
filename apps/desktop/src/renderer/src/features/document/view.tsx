import { Compartment, EditorState } from '@codemirror/state'
import { EditorView as CodeMirror, keymap } from '@codemirror/view'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import { Users, X } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { FileIcon } from '@/components/file-icon'
import { assetIntents } from '@/features/assets/intent'
import { ImageFacts } from '@/features/assets/view'
import { commandIntents } from '@/features/commands/intent'
import { editorIntents } from '@/features/editor/intent'
import { linkIntents } from '@/features/links/intent'
import { previewIntents } from '@/features/preview/intent'
import { useSettings } from '@/features/settings/model'
import { useShownColumns } from '@/features/workbench/view'
import { applyEditorSettings, colorFile, editorExtensions } from '@/kit/codemirror'
import { createEditorHandle } from '@/kit/editor-handle'
import { formatKeys } from '@/kit/format-commands'
import { imageInput } from '@/kit/image-input'
import { markdownCompletion } from '@/kit/markdown-completion'
import { linkAt } from '@/kit/source-links'
import { topLine } from '@/kit/source-scroll'
import { cn } from '@/lib/utils'
import { documentIntents } from './intent'
import {
  canFormat,
  isRemoteOpen,
  useDocument,
  useTabs,
  type DocumentState,
  type Tab,
} from './model'

/** Reports the first visible source line so the preview can follow, at most once per frame. */
function followScroll(isShown: () => boolean) {
  let frame = 0
  return CodeMirror.domEventHandlers({
    scroll(_event, view) {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (isShown()) previewIntents.followSource(topLine(view))
      })
    },
  })
}

/** Ctrl+click follows the link under the pointer; elsewhere it adds a cursor, as always. */
const followLinks = CodeMirror.domEventHandlers({
  mousedown(event, view) {
    if (!event.ctrlKey || event.button !== 0) return false
    const pos = view.posAtCoords(event)
    const href = pos === null ? null : linkAt(view.state, pos)
    if (href === null) return false
    event.preventDefault()
    void linkIntents.follow(href)
    return true
  },
})

const lead = () => previewIntents.lead('source')

/**
 * CodeMirror bound to the Y.Text of one open document. In the background it stays as it is, with its
 * cursor, scroll position and folds, and follows the changes of others, but nothing listens to it.
 */
function Editor({ tab, shown }: { tab: Tab; shown: boolean }) {
  const { key, kind, title, readOnly } = tab
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<CodeMirror | null>(null)
  const listening = useRef(false)
  const editable = useRef(new Compartment())
  const settings = useSettings((s) => s.state.settings)
  const visible = useShownColumns()?.source ?? false

  useEffect(() => {
    const binding = documentIntents.binding(key)
    if (!host.current || !binding) return
    const editor = new CodeMirror({
      parent: host.current,
      state: EditorState.create({
        doc: binding.ytext.toString(),
        extensions: [
          editorExtensions(kind ?? 'text', useSettings.getState().state.settings),
          yCollab(binding.ytext, binding.awareness, { undoManager: binding.undoManager }),
          // yCollab only handles native historyUndo/Redo input events, which Chromium never fires for CodeMirror.
          keymap.of(yUndoManagerKeymap),
          editable.current.of(EditorState.readOnly.of(false)),
          followScroll(() => listening.current),
          kind === 'markdown'
            ? [
                formatKeys(editorIntents.run),
                markdownCompletion(linkIntents),
                followLinks,
                imageInput(assetIntents.add),
              ]
            : [],
          CodeMirror.updateListener.of((update) => {
            if (update.focusChanged && !update.view.hasFocus) void documentIntents.focusLeft(key)
            if (!listening.current) return
            if (update.selectionSet) lead()
            if (update.docChanged || update.selectionSet) {
              editorIntents.changed({ text: update.docChanged })
            }
          }),
        ],
      }),
    })
    view.current = editor
    if (kind === 'text') void colorFile(editor, title)
    return () => {
      view.current = null
      editor.destroy()
    }
  }, [key, kind, title])

  useEffect(() => {
    const editor = view.current
    const binding = documentIntents.binding(key)
    if (!shown || !editor || !binding) return
    listening.current = true
    const detach = editorIntents.attach(
      createEditorHandle(editor, () => binding.undoManager.stopCapturing()),
    )
    editor.focus()
    const place = documentIntents.takePlace(key)
    if (place) documentIntents.show(place)
    return () => {
      listening.current = false
      detach()
    }
  }, [shown, key, kind, title])

  useEffect(() => {
    if (!shown) return
    if (!visible) return previewIntents.sourceShows(false)
    // Once it knows how high its lines are in the width it has now.
    view.current?.requestMeasure({
      read: () => {},
      write: () => queueMicrotask(() => previewIntents.sourceShows(true)),
    })
  }, [shown, visible, kind])

  useEffect(() => {
    view.current?.dispatch({
      effects: editable.current.reconfigure(EditorState.readOnly.of(readOnly)),
    })
  }, [readOnly])

  useEffect(() => {
    if (view.current) applyEditorSettings(view.current, settings)
  }, [settings])

  return (
    <div
      ref={host}
      // Not `hidden`, which would forget the scroll position and the heights of the lines.
      className={cn('absolute inset-0 overflow-hidden', !shown && 'invisible')}
      inert={!shown}
      aria-label="Source"
      onWheelCapture={lead}
      onPointerDownCapture={lead}
      onKeyDownCapture={lead}
    />
  )
}

/** The source column: an editor for each open document, or why there is none. */
export function SourceView() {
  const state = useDocument((s) => s.state)
  const tabs = useTabs((s) => s.state)
  const formats = canFormat(state)

  useEffect(() => {
    // The editor tells by itself, but a task in the preview may have been ticked.
    const left = () => void documentIntents.focusLeft()
    window.addEventListener('blur', left)
    return () => window.removeEventListener('blur', left)
  }, [])

  useEffect(() => {
    commandIntents.offerFormats(formats)
  }, [formats])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {tabs.tag === 'open' &&
        tabs.tabs.map(
          (tab) =>
            tab.session !== null && (
              <Editor key={`${tab.key} ${tab.session}`} tab={tab} shown={tab.key === tabs.active} />
            ),
        )}
      <Notice state={state} />
    </div>
  )
}

/** What the source column has to say about a document that it has no editor for. */
function Notice({ state }: { state: DocumentState }) {
  switch (state.tag) {
    case 'empty':
      return <Placeholder>Open a file on the left, or create one.</Placeholder>
    case 'loading':
      return <Placeholder>Opening {state.title}…</Placeholder>
    case 'failed':
    case 'closed':
      return (
        <Placeholder>
          <span className="text-destructive">{state.reason}</span>
        </Placeholder>
      )
    case 'viewed':
      return <ImageFacts path={state.ref.path} /> // a PDF only has a preview
    default:
      return null
  }
}

/** The keys that go from tab to tab, by the step they make. */
const STEPS: Readonly<Record<string, (at: number, count: number) => number>> = {
  ArrowLeft: (at, count) => (at - 1 + count) % count,
  ArrowRight: (at, count) => (at + 1) % count,
  Home: () => 0,
  End: (_at, count) => count - 1,
}

/** The open documents, above their source and preview. */
export function TabBarView() {
  const tabs = useTabs((s) => s.state)
  const active = tabs.tag === 'open' ? tabs.active : null
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const shown = list.current?.querySelector('[aria-selected="true"]')?.parentElement
    void shown?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active])

  if (tabs.tag === 'none') return null

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
    const at = all.indexOf(event.target as HTMLElement)
    const closes = event.key === 'Delete'
    const next = closes
      ? (all[at + 1] ?? all[at - 1])
      : all[STEPS[event.key]?.(at, all.length) ?? -1]
    if (at < 0 || !(closes || next)) return
    event.preventDefault()
    if (closes) void documentIntents.closeTab(tabs.tabs[at]!.key)
    next?.focus()
  }

  return (
    <div
      ref={list}
      role="tablist"
      aria-label="Open files"
      onKeyDown={onKeyDown}
      className="flex h-8 shrink-0 overflow-x-auto border-b border-separator bg-surface text-xs [scrollbar-width:none]"
    >
      {tabs.tabs.map((tab) => (
        <TabView key={tab.key} tab={tab} shown={tab.key === active} />
      ))}
    </div>
  )
}

function TabView({ tab, shown }: { tab: Tab; shown: boolean }) {
  const { key, ref, title, dirty, readOnly } = tab
  const close = () => void documentIntents.closeTab(key)
  return (
    <div
      role="presentation"
      onAuxClick={(event) => event.button === 1 && close()}
      className={cn(
        'group flex max-w-56 min-w-24 shrink-0 items-center border-r border-separator pr-1.5',
        shown
          ? 'bg-background text-foreground shadow-[inset_0_1px] shadow-primary'
          : 'text-subtle-foreground hover:bg-raised/60',
      )}
    >
      <button
        type="button"
        role="tab"
        aria-selected={shown}
        tabIndex={shown ? 0 : -1}
        title={ref.kind === 'local' ? ref.path : `Shared / ${title}`}
        onClick={() => documentIntents.activate(key)}
        className="flex h-full min-w-0 flex-1 items-center gap-1.5 pr-1 pl-2.5 outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-3.5 [&_svg]:shrink-0"
      >
        {ref.kind === 'local' ? (
          <FileIcon path={ref.path} />
        ) : (
          <Users className="text-muted-foreground" />
        )}
        <span className="truncate">{title}</span>
        {dirty && <span className="sr-only">, unsaved</span>}
        {readOnly && <span className="sr-only">, read-only</span>}
      </button>
      <button
        type="button"
        tabIndex={-1} // Delete does it
        aria-label={`Close ${title}`}
        title={dirty ? 'Close (unsaved changes are kept as a draft)' : 'Close'}
        onClick={close}
        className="relative grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground hover:bg-raised hover:text-foreground"
      >
        {dirty && (
          <span aria-hidden className="size-2 rounded-full bg-warning group-hover:invisible" />
        )}
        <X className={cn('absolute size-3.5', dirty && 'invisible group-hover:visible')} />
      </button>
    </div>
  )
}

function Placeholder({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
      {children}
    </div>
  )
}

const dot = 'inline-block size-1.5 shrink-0 rounded-full'

/** Status-bar summary of the open document: saved state for files, sync state for shared docs. */
export function DocumentStatusView() {
  const state = useDocument((s) => s.state)
  let tone = 'bg-muted-foreground'
  let text: string
  let detail: string | null = null

  switch (state.tag) {
    case 'local':
      text = state.saving ? 'Saving…' : state.dirty ? 'Unsaved changes' : 'Saved'
      tone = state.dirty ? 'bg-warning' : 'bg-success'
      if (state.error) detail = state.error
      else if (state.diskChanged) detail = 'Changed on disk — saving will overwrite it'
      break
    case 'connecting':
      text = 'Connecting…'
      break
    case 'synced':
      text = state.role === 'viewer' ? 'Synced · read-only' : 'Synced'
      tone = 'bg-success'
      break
    case 'offline':
      text = 'Offline'
      detail = 'Edits are kept on this machine and sync when the server is back'
      tone = 'bg-warning'
      break
    case 'closed':
      text = 'Disconnected'
      tone = 'bg-destructive'
      break
    default:
      return null
  }

  return (
    <span role="status" className="flex min-w-0 items-center gap-1.5">
      <span aria-hidden className={`${dot} ${tone}`} />
      <span className="truncate">{text}</span>
      {detail && <span className="truncate text-muted-foreground">· {detail}</span>}
    </span>
  )
}

/** Everyone else in the shared document, as coloured initials. */
export function PeersView() {
  const state = useDocument((s) => s.state)
  if (!isRemoteOpen(state) || state.peers.length === 0) return null
  return (
    <ul className="flex items-center -space-x-1" aria-label="Collaborators">
      {state.peers.map((peer) => (
        <li
          key={peer.clientId}
          title={peer.name}
          className="grid size-5 place-items-center rounded-full text-[10px] font-semibold text-background uppercase ring-2 ring-surface"
          style={{ backgroundColor: peer.color }}
        >
          {peer.name.slice(0, 1)}
        </li>
      ))}
    </ul>
  )
}
