import type { OpenText, SearchQuery, SearchResults } from '@co-write/shared'
import { requireApi } from '@/server/repository'

export interface SearchRepository {
  /** Searches the documents of the project, with `open` as the texts of those that are not saved. */
  search(query: SearchQuery, open: readonly OpenText[]): Promise<SearchResults>
}

export const searchRepository: SearchRepository = {
  search: (query, open) =>
    requireApi('Searching files needs the desktop app').searchProject(query, open),
}
