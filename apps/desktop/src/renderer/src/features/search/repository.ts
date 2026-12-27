import type { OpenText, SearchQuery, SearchResults } from '@co-write/shared'
import { requireApi } from '@/server/repository'

export interface SearchRepository {
  /** Searches the documents of the project, with `open` as the text of the one that is open. */
  search(query: SearchQuery, open: OpenText | null): Promise<SearchResults>
}

export const searchRepository: SearchRepository = {
  search: (query, open) =>
    requireApi('Searching files needs the desktop app').searchProject(query, open),
}
