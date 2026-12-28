import { createDfaModel } from '@/kit/dfa'

export type Editor =
  | { readonly tag: 'detached' }
  | {
      readonly tag: 'attached'
      readonly line: number
      readonly col: number
      readonly cursors: number
      /** Characters selected by all cursors together. */
      readonly selected: number
      /** Size of the text; lags behind typing until it pauses. */
      readonly words: number
      readonly chars: number
    }

/**
 *   detached ◄─► attached ⟲ (cursor moved, text counted, another document's editor)
 */
export const useEditor = createDfaModel<Editor>(
  { tag: 'detached' },
  { detached: ['attached'], attached: ['attached', 'detached'] },
)
