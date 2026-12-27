import type { SearchQuery, SearchResults } from '@co-write/shared'
import { createDfaModel } from '@/kit/dfa'

/** `query` is what the field and the options say, also when there is nothing to look for. */
export type Search = { readonly query: SearchQuery } & (
  | { readonly tag: 'idle' }
  /** With the results of the search before it, to show until there are new ones. */
  | { readonly tag: 'searching'; readonly results: SearchResults | null }
  | { readonly tag: 'results'; readonly results: SearchResults }
  | { readonly tag: 'failed'; readonly error: string }
)

/**
 *   idle ⟲ ◄──► searching ⟲ ◄──► results | failed
 *    ▲                               │
 *    └───────────────────────────────┘ (nothing to look for, or in, any more)
 */
export const useSearch = createDfaModel<Search>(
  { tag: 'idle', query: { text: '', regex: false, caseSensitive: false, wholeWord: false } },
  {
    idle: ['idle', 'searching'],
    searching: ['searching', 'results', 'failed', 'idle'],
    results: ['searching', 'idle'],
    failed: ['searching', 'idle'],
  },
)
