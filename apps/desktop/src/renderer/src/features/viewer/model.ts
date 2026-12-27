import { createDfaModel } from '@/kit/dfa'
import { fitScale, type Size } from '@/kit/zoom'

export type Viewer =
  | { readonly tag: 'closed' }
  | {
      readonly tag: 'open'
      /** `fit` follows the size of the box; a number is a scale the reader chose. */
      readonly zoom: 'fit' | number
      /** In its own pixels; null until it has loaded. */
      readonly image: Size | null
      /** The room there is for it; null until measured. */
      readonly box: Size | null
    }

/** The scale the image is shown at; null while there is nothing to show. */
export function scaleOf(state: Viewer): number | null {
  if (state.tag === 'closed' || !state.image || !state.box) return null
  return state.zoom === 'fit' ? fitScale(state.image, state.box) : state.zoom
}

/** closed ◄─► open ⟲ (measured, zoomed, or another image) */
export const useViewer = createDfaModel<Viewer>(
  { tag: 'closed' },
  { closed: ['open'], open: ['open', 'closed'] },
)
