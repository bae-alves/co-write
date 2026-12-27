import { stepScale, wheelScale, type Size } from '@/kit/zoom'
import { scaleOf, useViewer, type Viewer } from './model'

export interface ViewerDeps {
  readonly model: typeof useViewer
}

/** The zoom of the image that is open. There is one at a time, and each starts out fitting. */
export function createViewerIntents({ model }: ViewerDeps) {
  const state = () => model.getState().state
  let current: object | null = null

  const update = (change: Partial<Extract<Viewer, { tag: 'open' }>>) => {
    const now = state()
    if (now.tag === 'open') model.getState().go({ ...now, ...change })
  }
  const zoom = (next: (scale: number) => number) => {
    const scale = scaleOf(state())
    if (scale !== null) update({ zoom: next(scale) })
  }
  const fit = () => update({ zoom: 'fit' })
  const actualSize = () => zoom(() => 1)

  return {
    /** A view shows an image. Returns the function to call when it goes away. */
    open(): () => void {
      const opened = (current = {})
      model.getState().go({ tag: 'open', zoom: 'fit', image: null, box: null })
      return () => {
        if (current === opened) model.getState().go({ tag: 'closed' })
      }
    },

    measured(sizes: { readonly image?: Size; readonly box?: Size }): void {
      update(sizes)
    },

    zoomIn: () => zoom((scale) => stepScale(scale, 1)),
    zoomOut: () => zoom((scale) => stepScale(scale, -1)),
    zoomBy: (wheelDelta: number) => zoom((scale) => wheelScale(scale, wheelDelta)),
    fit,
    actualSize,
    toggleFit(): void {
      const now = state()
      if (now.tag === 'open' && now.zoom === 'fit') actualSize()
      else fit()
    },
  }
}

export const viewerIntents = createViewerIntents({ model: useViewer })
