import { isDiagram, type TextKind } from '@co-write/shared'
import type { Root } from 'hast'
import { editorIntents } from '@/features/editor/intent'
import { loadGrammars } from '@/kit/highlight'
import { ID_PREFIX, lineOfId, renderMarkdown } from '@/kit/markdown'
import { renderRtf } from '@/kit/rtf'
import { drawSvg } from '@/kit/svg'
import { schedule, type Schedule } from '@/kit/schedule'
import { usePreview, type Side } from './model'

export interface PreviewDeps {
  readonly model: typeof usePreview
  /** Makes a page of the text of a document. */
  readonly render: Readonly<Record<'markdown' | 'rtf', (text: string) => Root>>
  readonly loadGrammars: typeof loadGrammars
  readonly draw: typeof drawSvg
  /** Scrolls the source so that `line` is at its top. */
  readonly scrollSource: (line: number) => void
  readonly placeCursor: (line: number) => void
  /** Ticks or unticks the task on `line` if it still reads `text`. False if nothing changed. */
  readonly toggleInSource: (line: number, text: string) => boolean
  readonly schedule: Schedule
}

const RENDER_DELAY_MS = 120

export function createPreviewIntents({
  model,
  render,
  loadGrammars,
  draw,
  scrollSource,
  placeCursor,
  toggleInSource,
  schedule,
}: PreviewDeps) {
  let kind: TextKind = 'markdown'
  let cancelPending: (() => void) | null = null
  let latest = ''
  /** Where the page starts out. */
  let start = 1
  /** The text on screen; behind `latest` while a render is waiting. */
  let rendered = ''

  const toPage = () => render[kind === 'rtf' ? 'rtf' : 'markdown']

  const renderDrawing = () => {
    if (latest.trim() === '') return model.getState().go({ tag: 'drawing', url: null, error: null })
    const drawing = draw(latest)
    if ('url' in drawing) return model.getState().go({ tag: 'drawing', ...drawing, error: null })
    const state = model.getState().state
    const lastGood = state.tag === 'drawing' ? state.url : null
    model.getState().go({ tag: 'drawing', url: lastGood, ...drawing })
  }

  const renderNow = () => {
    cancelPending?.()
    cancelPending = null
    if (kind === 'text') return
    if (kind === 'svg') return renderDrawing()
    if (isDiagram(kind)) return model.getState().go({ tag: 'diagram', kind, source: latest })
    rendered = latest
    const state = model.getState().state
    const kept =
      state.tag === 'rendered'
        ? state
        : { anchorLine: start, leader: 'source' as const, target: null }
    const tree = toPage()(latest)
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

  const clear = () => {
    cancelPending?.()
    cancelPending = null
    latest = ''
    start = 1
    kind = 'markdown'
    model.getState().go({ tag: 'empty' })
  }

  return {
    /** Another document is shown, from `line` on: the old scroll position means nothing here. */
    opened(next: TextKind, text: string, line = 1): void {
      clear()
      kind = next
      latest = text
      start = line
      renderNow()
    },

    /** An image or a PDF was opened. */
    fileOpened(path: string): void {
      clear()
      model.getState().go({ tag: 'viewed', path })
    },

    /** The open document as it is now, all of its code highlighted; null if it has no pages. */
    async page(): Promise<Root | null> {
      if (model.getState().state.tag !== 'rendered') return null
      const [text, page] = [latest, toPage()]
      const tree = page(text)
      return (await loadGrammars(tree)) ? page(text) : tree
    },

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

    /** Shows `line` at the top, wherever the reader is. */
    showLine(line: number): void {
      const { state } = model.getState()
      if (state.tag !== 'rendered') return
      model.getState().go({ ...state, leader: 'preview', target: { line } })
    },

    /** The source line at the top. */
    line(): number {
      const { state } = model.getState()
      return state.tag === 'rendered' ? state.anchorLine : 1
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

    /**
     * The source editor is there now, or its column was shown or hidden. While it is hidden the
     * preview leads: squeezed to nothing, the source scrolls by itself. Then it has to catch up.
     */
    sourceShows(shows: boolean): void {
      if (!shows) return this.lead('preview')
      const { state } = model.getState()
      if (state.tag === 'rendered' && state.leader === 'preview') scrollSource(state.anchorLine)
    },

    /**
     * Scrolls to the heading or footnote with this id (as links write it, unprefixed). The cursor
     * goes along: it is what tells where the reader is, and where to go back to.
     */
    revealAnchor(id: string): void {
      const { state } = model.getState()
      if (state.tag !== 'rendered') return
      const line = lineOfId(state.tree, id)
      // Before the preview leads: the source does when its cursor moves.
      if (line !== null) placeCursor(line)
      model.getState().go({ ...state, leader: 'preview', target: { id: `${ID_PREFIX}${id}` } })
    },

    clear,
  }
}

export const previewIntents = createPreviewIntents({
  model: usePreview,
  render: { markdown: renderMarkdown, rtf: renderRtf },
  loadGrammars,
  draw: drawSvg,
  scrollSource: (line) => editorIntents.scrollToLine(line),
  placeCursor: (line) => editorIntents.placeCursor(line),
  toggleInSource: (line, text) => editorIntents.toggleTask(line, text),
  schedule,
})
