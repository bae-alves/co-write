import type { DiagramKind } from '@co-write/shared'
import type { Root } from 'hast'
import { createDfaModel } from '@/kit/dfa'

export type Side = 'source' | 'preview'

export type Preview =
  | { readonly tag: 'empty' }
  | {
      readonly tag: 'rendered'
      /** Sanitized HTML syntax tree of the current document. */
      readonly tree: Root
      /** The source line at the top of both columns; 12.5 is halfway down line 12. */
      readonly anchorLine: number
      /** The column the reader is scrolling. The other one follows, and its own scrolling is ignored. */
      readonly leader: Side
      /**
       * The element a followed link points at, or the source line to show. A new object each time, so
       * it can be jumped to again.
       */
      readonly target: { readonly id: string } | { readonly line: number } | null
    }
  | {
      readonly tag: 'drawing'
      /** The last version of the open SVG that was one; null if there was none. */
      readonly url: string | null
      /** What is wrong with the current text, if anything. */
      readonly error: string | null
    }
  /** The text of a diagram file, for the view to have drawn. */
  | { readonly tag: 'diagram'; readonly kind: DiagramKind; readonly source: string }
  /** An image or a PDF of the project. */
  | { readonly tag: 'viewed'; readonly path: string }

/**
 *   empty ◄──► rendered ─┐
 *                 ▲      │ (new text, new anchor)
 *                 └──────┘
 *   An SVG file and a diagram are the same, `drawing` ⟲ and `diagram` ⟲. An image or a PDF is looked after elsewhere:
 *   empty ◄──► viewed
 */
export const usePreview = createDfaModel<Preview>(
  { tag: 'empty' },
  {
    empty: ['rendered', 'drawing', 'diagram', 'viewed', 'empty'],
    rendered: ['rendered', 'empty'],
    drawing: ['drawing', 'empty'],
    diagram: ['diagram', 'empty'],
    viewed: ['empty'],
  },
)
