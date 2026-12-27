import { loadGrammars } from '@/kit/highlight'
import { ID_PREFIX, renderMarkdown } from '@/kit/markdown'
import { usePreview } from './model'

export interface PreviewDeps {
  readonly model: typeof usePreview
  readonly render: typeof renderMarkdown
  readonly loadGrammars: typeof loadGrammars
  /** Runs `task` after `ms`; returns a cancel function. */
  readonly schedule: (task: () => void, ms: number) => () => void
}

const RENDER_DELAY_MS = 120

export function createPreviewIntents({ model, render, loadGrammars, schedule }: PreviewDeps) {
  let cancelPending: (() => void) | null = null
  let latest = ''

  const renderNow = () => {
    cancelPending = null
    const state = model.getState().state
    const { anchorLine, target } =
      state.tag === 'rendered' ? state : { anchorLine: 1, target: null }
    const tree = render(latest)
    model.getState().go({ tag: 'rendered', tree, anchorLine, target })
    // Code shows plain until its grammar is there. A render that is already waiting will do.
    void loadGrammars(tree).then((loaded) => {
      if (loaded && !cancelPending && model.getState().state.tag === 'rendered') renderNow()
    })
  }

  return {
    /** The document text changed. Renders right away the first time, then at most every 120 ms. */
    textChanged(text: string): void {
      latest = text
      if (model.getState().state.tag === 'empty') return renderNow()
      cancelPending ??= schedule(renderNow, RENDER_DELAY_MS)
    },

    /** The editor scrolled; keep the matching part of the preview in view. */
    followSource(line: number): void {
      const state = model.getState().state
      if (state.tag !== 'rendered' || state.anchorLine === line) return
      model.getState().go({ ...state, anchorLine: line })
    },

    /** Scrolls to the heading or footnote with this id (as links write it, unprefixed). */
    revealAnchor(id: string): void {
      const state = model.getState().state
      if (state.tag !== 'rendered') return
      model.getState().go({ ...state, target: { id: `${ID_PREFIX}${id}` } })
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
  schedule: (task, ms) => {
    const timer = setTimeout(task, ms)
    return () => clearTimeout(timer)
  },
})
