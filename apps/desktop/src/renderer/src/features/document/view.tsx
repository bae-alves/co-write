import { Compartment, EditorState } from '@codemirror/state'
import { EditorView as CodeMirror, keymap } from '@codemirror/view'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import { useEffect, useRef, type ReactNode } from 'react'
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
import { documentIntents } from './intent'
import { canFormat, isOpen, isReadOnly, isRemoteOpen, useDocument } from './model'

/** Reports the first visible source line so the preview can follow, at most once per frame. */
function followScroll() {
  let frame = 0
  return CodeMirror.domEventHandlers({
    scroll(_event, view) {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        previewIntents.followSource(topLine(view))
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

/** The source column: CodeMirror bound to the open document's Y.Text. */
export function SourceView() {
  const state = useDocument((s) => s.state)
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<CodeMirror | null>(null)
  const editable = useRef(new Compartment())

  const session = isOpen(state) ? state.session : null
  const kind = state.tag === 'local' ? state.kind : 'markdown'
  const title = isOpen(state) ? state.title : ''
  const readOnly = isReadOnly(state)
  const formats = canFormat(state)
  const settings = useSettings((s) => s.state.settings)
  const shows = useShownColumns()?.source ?? false

  useEffect(() => {
    const binding = session === null ? null : documentIntents.binding()
    if (!host.current || !binding) return
    const editor = new CodeMirror({
      parent: host.current,
      state: EditorState.create({
        doc: binding.ytext.toString(),
        extensions: [
          editorExtensions(kind, useSettings.getState().state.settings),
          yCollab(binding.ytext, binding.awareness, { undoManager: binding.undoManager }),
          // yCollab only handles native historyUndo/Redo input events, which Chromium never fires for CodeMirror.
          keymap.of(yUndoManagerKeymap),
          editable.current.of(EditorState.readOnly.of(false)),
          followScroll(),
          kind === 'markdown'
            ? [
                formatKeys(editorIntents.run),
                markdownCompletion(linkIntents),
                followLinks,
                imageInput(assetIntents.add),
              ]
            : [],
          CodeMirror.updateListener.of((update) => {
            if (update.focusChanged && !update.view.hasFocus) void documentIntents.focusLeft()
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
    editor.focus()
    const detach = editorIntents.attach(
      createEditorHandle(editor, () => binding.undoManager.stopCapturing()),
    )
    const place = documentIntents.takePlace()
    if (place) documentIntents.show(place)
    return () => {
      detach()
      view.current = null
      editor.destroy()
    }
  }, [session, kind, title])

  useEffect(() => {
    if (!shows) return previewIntents.sourceShows(false)
    // Once it knows how high its lines are in the width it has now.
    view.current?.requestMeasure({
      read: () => {},
      write: () => queueMicrotask(() => previewIntents.sourceShows(true)),
    })
  }, [shows, session, kind])

  useEffect(() => {
    view.current?.dispatch({
      effects: editable.current.reconfigure(EditorState.readOnly.of(readOnly)),
    })
  }, [readOnly, session])

  useEffect(() => {
    // The editor tells by itself, but a task in the preview may have been ticked.
    const left = () => void documentIntents.focusLeft()
    window.addEventListener('blur', left)
    return () => window.removeEventListener('blur', left)
  }, [])

  useEffect(() => {
    commandIntents.offerFormats(formats)
  }, [formats])

  useEffect(() => {
    if (view.current) applyEditorSettings(view.current, settings)
  }, [settings])

  if (state.tag === 'empty') {
    return <Placeholder>Open a file on the left, or create one.</Placeholder>
  }
  if (state.tag === 'loading') return <Placeholder>Opening {state.title}…</Placeholder>
  if (state.tag === 'failed' || state.tag === 'closed') {
    return (
      <Placeholder>
        <span className="text-destructive">{state.reason}</span>
      </Placeholder>
    )
  }
  // A PDF only has a preview.
  if (state.tag === 'viewed') return <ImageFacts path={state.ref.path} />
  return (
    <div
      ref={host}
      className="min-h-0 flex-1 overflow-hidden"
      aria-label="Source"
      onWheelCapture={lead}
      onPointerDownCapture={lead}
      onKeyDownCapture={lead}
    />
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
