import { createDfaModel } from '@/kit/dfa'

export type Asset =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly url: string; readonly bytes: number }
  | { readonly status: 'failed'; readonly reason: string }

/** The images of the open folder that are shown now or were a moment ago, by path. */
export interface Assets {
  readonly tag: 'ready'
  readonly images: ReadonlyMap<string, Asset>
}

/** ready ⟲ */
export const useAssets = createDfaModel<Assets>(
  { tag: 'ready', images: new Map() },
  { ready: ['ready'] },
)
