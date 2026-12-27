import type { Root } from 'hast'
import { createDfaModel } from '@/kit/dfa'

export type Preview =
  | { readonly tag: 'empty' }
  | {
      readonly tag: 'rendered'
      /** Sanitized HTML syntax tree of the current document. */
      readonly tree: Root
      /** The source line at the top of the editor; the preview keeps it in view. */
      readonly anchorLine: number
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
