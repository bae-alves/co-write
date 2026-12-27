import { editorIntents } from '@/features/editor/intent'
import { loadGrammars } from '@/kit/highlight'
import { ID_PREFIX, renderMarkdown } from '@/kit/markdown'
import { usePreview, type Side } from './model'

export interface PreviewDeps {
  readonly model: typeof usePreview
  readonly render: typeof renderMarkdown
  readonly loadGrammars: typeof loadGrammars
  /** Scrolls the source so that `line` is at its top. */
  readonly scrollSource: (line: number) => void
  /** Ticks or unticks the task on `line` if it still reads `text`. False if nothing changed. */
  readonly toggleInSource: (line: number, text: string) => boolean
  /** Runs `task` after `ms`; returns a cancel function. */
  readonly schedule: (task: () => void, ms: number) => () => void
}

const RENDER_DELAY_MS = 120

export function createPreviewIntents({
  model,
  render,
  loadGrammars,
  scrollSource,
  toggleInSource,
  schedule,
}: PreviewDeps) {
  let cancelPending: (() => void) | null = null
  let latest = ''
  /** The text on screen; behind `latest` while a render is waiting. */
  let rendered = ''

  const renderNow = () => {
    cancelPending?.()
    cancelPending = null
    rendered = latest
    const state = model.getState().state
    const kept =
      state.tag === 'rendered' ? state : { anchorLine: 1, leader: 'source' as const, target: null }
    const tree = render(latest)
    model.getState().go({ ...kept, tag: 'rendered', tree })
    // Code shows plain until its grammar is there. A render that is already waiting will do.
    void loadGrammars(tree).then((loaded) => {
      if (loaded && !cancelPending && model.getState().state.tag === 'rendered') renderNow()
    })
  }

  /** Takes `line` as the place to show, if `side` leads. */
  const follow = (side: Side, line: number): boolean => {
    const state = model.getState().state
    if (state.tag !== 'rendered' || state.leader !== side || state.anchorLine === line) return false
    model.getState().go({ ...state, anchorLine: line })
    return true
  }

  return {
    /** The document text changed. Renders right away the first time, then at most every 120 ms. */
    textChanged(text: string): void {
      latest = text
      if (model.getState().state.tag === 'empty') return renderNow()
      cancelPending ??= schedule(renderNow, RENDER_DELAY_MS)
    },

    /**
     * The reader turned to this column (wheel, pointer, key or cursor), so the other one follows it.
     * Scroll events alone can't tell: following causes them too, as does a change of the text.
     */
    lead(leader: Side): void {
      const state = model.getState().state
      if (state.tag !== 'rendered' || state.leader === leader) return
      model.getState().go({ ...state, leader })
    },

    /** The source scrolled; the preview follows if the source leads. */
    followSource(line: number): void {
      follow('source', line)
    },

    /** The preview scrolled; the source follows if the preview leads. */
    followPreview(line: number): void {
      if (follow('preview', line)) scrollSource(line)
    },

    /** The box of the task on `line` was clicked. Shows the change without the usual delay. */
    toggleTask(line: number): void {
      if (model.getState().state.tag !== 'rendered') return
      // The text may have moved on since it was rendered, so name the line by what it said.
      const text = rendered.split('\n')[line - 1]
      if (text !== undefined && toggleInSource(line, text) && cancelPending) renderNow()
    },

    /** The source editor is there now. The preview may have moved on without it, to an anchor. */
    sourceOpened(): void {
      const state = model.getState().state
      if (state.tag === 'rendered' && state.leader === 'preview') scrollSource(state.anchorLine)
    },

    /** Scrolls to the heading or footnote with this id (as links write it, unprefixed). */
    revealAnchor(id: string): void {
      const state = model.getState().state
      if (state.tag !== 'rendered') return
      model.getState().go({ ...state, leader: 'preview', target: { id: `${ID_PREFIX}${id}` } })
    },

    clear(): void {
      cancelPending?.()
      cancelPending = null
      latest = ''
      model.getState().go({ tag: 'empty' })
    },
  }
}

export const previewIntents = createPreviewIntents({
  model: usePreview,
  render: renderMarkdown,
  loadGrammars,
  scrollSource: (line) => editorIntents.scrollToLine(line),
  toggleInSource: (line, text) => editorIntents.toggleTask(line, text),
  schedule: (task, ms) => {
    const timer = setTimeout(task, ms)
    return () => clearTimeout(timer)
  },
})
