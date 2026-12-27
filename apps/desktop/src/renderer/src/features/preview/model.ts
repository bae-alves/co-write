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
      /** The element a followed link points at. A new object each time, so it can be jumped to again. */
      readonly target: { readonly id: string } | null
    }
  | {
      readonly tag: 'drawing'
      /** The last version of the open SVG that was one; null if there was none. */
      readonly url: string | null
      /** What is wrong with the current text, if anything. */
      readonly error: string | null
    }
  /** An image file of the project. */
  | { readonly tag: 'image'; readonly path: string }

/**
 *   empty ◄──► rendered ─┐
 *                 ▲      │ (new text, new anchor)
 *                 └──────┘
 *   drawing is the same for an SVG file: empty ◄──► drawing ⟲, and an image never changes:
 *   empty ◄──► image
 */
export const usePreview = createDfaModel<Preview>(
  { tag: 'empty' },
  {
    empty: ['rendered', 'drawing', 'image', 'empty'],
    rendered: ['rendered', 'empty'],
    drawing: ['drawing', 'empty'],
    image: ['empty'],
  },
)
