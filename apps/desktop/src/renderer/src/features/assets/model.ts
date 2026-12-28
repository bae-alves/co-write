import { createDfaModel } from '@/kit/dfa'

export type Asset =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly url: string; readonly bytes: number }
  | { readonly status: 'failed'; readonly reason: string }

export interface Assets {
  readonly tag: 'ready'
  /** The images of the open folder that are shown now or were a moment ago, by path. */
  readonly images: ReadonlyMap<string, Asset>
  /** Why an image could not be added, for a moment. */
  readonly notice: string | null
}

/** ready ⟲ */
export const useAssets = createDfaModel<Assets>(
  { tag: 'ready', images: new Map(), notice: null },
  { ready: ['ready'] },
)
