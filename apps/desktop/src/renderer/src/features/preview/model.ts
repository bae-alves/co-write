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

/**
 *   empty ◄──► rendered ─┐
 *                 ▲      │ (new text, new anchor)
 *                 └──────┘
 */
export const usePreview = createDfaModel<Preview>(
  { tag: 'empty' },
  { empty: ['rendered', 'empty'], rendered: ['rendered', 'empty'] },
)
