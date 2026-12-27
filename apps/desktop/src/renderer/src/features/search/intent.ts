import type { OpenText, SearchMatch, SearchQuery } from '@co-write/shared'
import { documentIntents } from '@/features/document/intent'
import { localPath, useDocument } from '@/features/document/model'
import { projectIntents } from '@/features/project/intent'
import { useProject } from '@/features/project/model'
import { workbenchIntents } from '@/features/workbench/intent'
import type { Place } from '@/kit/editor-handle'
import { remoteMessage } from '@/kit/errors'
import { schedule, type Schedule } from '@/kit/schedule'
import { useSearch } from './model'
import { searchRepository, type SearchRepository } from './repository'

export interface SearchDeps {
  readonly model: typeof useSearch
  readonly repository: SearchRepository
  /** The open file as it is on screen; null if it is no text file of the project. */
  readonly openText: () => OpenText | null
  readonly openFile: (path: string, at: Place) => Promise<void>
  readonly showView: () => void
  /** Tells when a project has been opened (true) or left. */
  readonly onProject: (listener: (open: boolean) => void) => () => void
  readonly schedule: Schedule
}

const TYPING_DELAY_MS = 200

/** Finds text in all documents of the project. */
export function createSearchIntents(deps: SearchDeps) {
  const { model, repository } = deps
  /** The question that counts: answers to older ones are dropped. */
  let latest = 0
  let cancelPending: (() => void) | null = null
  let focusField: (() => void) | null = null

  /** From here on, nothing that was asked before matters. */
  const startAfresh = (): number => {
    cancelPending?.()
    cancelPending = null
    return ++latest
  }

  const run = async (id: number, query: SearchQuery): Promise<void> => {
    try {
      const results = await repository.search(query, deps.openText())
      if (id === latest) model.getState().go({ tag: 'results', query, results })
    } catch (error) {
      if (id === latest) model.getState().go({ tag: 'failed', query, error: remoteMessage(error) })
    }
  }

  /** Searches for `query` after `delay`, or right away. */
  const ask = (query: SearchQuery, delay: number | null): void => {
    const id = startAfresh()
    if (query.text === '') return model.getState().go({ tag: 'idle', query })
    const { state } = model.getState()
    const results = 'results' in state ? state.results : null
    model.getState().go({ tag: 'searching', query, results })
    if (delay === null) void run(id, query)
    else cancelPending = deps.schedule(() => void run(id, query), delay)
  }

  return {
    /** The text or an option changed. Searches once typing pauses. */
    search(change: Partial<SearchQuery>): void {
      ask({ ...model.getState().state.query, ...change }, TYPING_DELAY_MS)
    },

    /** Searches right away: the documents may have changed since. */
    again(): void {
      ask(model.getState().state.query, null)
    },

    /** Opens the file `path` with `match` selected. */
    async open(path: string, { line, col, length }: SearchMatch): Promise<void> {
      await deps.openFile(path, { line, match: { col, length } })
    },

    /** Shows the search, ready to type. */
    show(): void {
      deps.showView()
      // The field can't be focused before it shows.
      deps.schedule(() => focusField?.(), 0)
    },

    /** The field is there now. Returns the function to call when it goes. */
    attachField(focus: () => void): () => void {
      focusField = focus
      return () => {
        if (focusField === focus) focusField = null
      }
    },

    /** Keeps the results about the project that is open. */
    listen(): () => void {
      return deps.onProject((open) => {
        if (open) return this.again()
        startAfresh()
        model.getState().go({ tag: 'idle', query: model.getState().state.query })
      })
    },
  }
}

export const searchIntents = createSearchIntents({
  model: useSearch,
  repository: searchRepository,
  openText: () => {
    const path = localPath(useDocument.getState().state)
    const content = documentIntents.text()
    return path === null || content === null ? null : { path, content }
  },
  openFile: (path, at) => projectIntents.openFile(path, at),
  showView: () => workbenchIntents.showSidebar('search'),
  onProject: (listener) =>
    useProject.subscribe((now, before) => {
      const open = now.state.tag === 'open'
      if (open !== (before.state.tag === 'open')) listener(open)
    }),
  schedule,
})
