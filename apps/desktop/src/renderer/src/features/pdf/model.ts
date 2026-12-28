import { createDfaModel } from '@/kit/dfa'

export type Pdf =
  | { readonly tag: 'closed' }
  | { readonly tag: 'loading'; readonly path: string }
  | {
      readonly tag: 'open'
      readonly path: string
      readonly pages: number
      /** How high the first page is for its width. The others are taken to be alike until they are drawn. */
      readonly ratio: number
      /** Another one each time the file is read. */
      readonly version: number
      /** How wide the pages are; 1 fits the column. */
      readonly zoom: number
      /** How far it was scrolled when it opened, in widths of a page. */
      readonly top: number
    }
  | { readonly tag: 'failed'; readonly path: string; readonly reason: string }

/**
 *   closed ──► loading ──► open ⟲ (zoomed, or changed on disk)
 *     ▲           └──► failed ──► open
 *     └── any ─────────────┘        any ──► loading (another file)
 */
export const usePdf = createDfaModel<Pdf>(
  { tag: 'closed' },
  {
    closed: ['loading'],
    loading: ['open', 'failed', 'loading', 'closed'],
    open: ['open', 'loading', 'closed'],
    failed: ['open', 'failed', 'loading', 'closed'],
  },
)
