import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Worker } from 'node:worker_threads'
import {
  MAX_FILE_BYTES,
  type FileMatches,
  type OpenText,
  type SearchMatch,
  type SearchQuery,
  type SearchResults,
} from '@co-write/shared'

const MAX_MATCHES = 2_000
const MAX_MATCHES_PER_FILE = 200
const BUDGET_MS = 2_000
/** How much of a line is shown around a match, and of the match itself. */
const MAX_BEFORE = 40
const MAX_SHOWN = 200

export interface SearchJob {
  readonly root: string
  /** Relative to `root`; what is searched, in this order. */
  readonly paths: readonly string[]
  readonly query: SearchQuery
  /** Searched instead of the files at their paths. */
  readonly open: readonly OpenText[]
}

/** What the worker finds: a file with matches, or that it left some out. */
export type Found = FileMatches | { readonly truncated: true }

function patternOf({ text, regex, caseSensitive, wholeWord }: SearchQuery): RegExp {
  const source = regex ? text : text.replace(/[\\^$.*+?()[\]{}|/]/g, String.raw`\$&`)
  const letter = String.raw`[\p{L}\p{N}_]`
  return new RegExp(
    wholeWord ? `(?<!${letter})(?:${source})(?!${letter})` : source,
    caseSensitive ? 'gu' : 'giu',
  )
}

/** Throws an error for the user if `query` can't be searched for. */
export function checkQuery(query: SearchQuery): void {
  if (!query.regex) return
  try {
    new RegExp(query.text, 'u')
  } catch (error) {
    // `Invalid regular expression: /(/u: Unterminated group`; the user knows what they typed.
    const reason = error instanceof Error ? error.message.split(': ').at(-1) : String(error)
    throw new Error(`Not a regular expression: ${reason}`, { cause: error })
  }
}

/** Half a character may be left where a text was cut. */
const whole = (text: string): string => text.replace(/^[\udc00-\udfff]|[\ud800-\udbff]$/g, '')

const cutEnd = (text: string): string =>
  text.length > MAX_SHOWN ? `${whole(text.slice(0, MAX_SHOWN))}…` : text

const cutStart = (text: string): string =>
  text.length > MAX_BEFORE ? `…${whole(text.slice(-MAX_BEFORE))}` : text

/** The first `limit` matches. */
function matchesIn(text: string, pattern: RegExp, limit: number): SearchMatch[] {
  const found: SearchMatch[] = []
  const lines = text.split(/\r\n?|\n/)
  for (const [index, line] of lines.entries()) {
    for (const { 0: match, index: at } of line.matchAll(pattern)) {
      if (match === '') continue
      if (found.length === limit) return found
      found.push({
        line: index + 1,
        col: at + 1,
        length: match.length,
        before: cutStart(line.slice(0, at).trimStart()),
        match: cutEnd(match),
        after: cutEnd(line.slice(at + match.length)),
      })
    }
  }
  return found
}

function readText(file: string): string | null {
  try {
    return statSync(file).size <= MAX_FILE_BYTES ? readFileSync(file, 'utf8') : null
  } catch {
    return null
  }
}

/** Runs in the worker, as it blocks: reads and searches one file after the other. */
export function* searchFiles({ root, paths, query, open }: SearchJob): Generator<Found> {
  const texts = new Map(open.map(({ path, content }) => [path, content]))
  const pattern = patternOf(query)
  let left = MAX_MATCHES
  for (const path of paths) {
    const text = texts.get(path) ?? readText(join(root, path))
    if (text === null) continue
    const limit = Math.min(left, MAX_MATCHES_PER_FILE)
    const found = matchesIn(text, pattern, limit + 1) // one more tells whether that is all
    const matches = found.slice(0, limit)
    left -= matches.length
    if (matches.length > 0) yield { path, matches }
    if (found.length > limit) {
      yield { truncated: true }
      if (left === 0) return
    }
  }
}

/**
 * Collects what a worker finds. It is stopped when `signal` says so and when the time is up, since
 * a regular expression can take forever; what it has found until then counts.
 */
export function runSearch(
  worker: Pick<Worker, 'on' | 'terminate'>,
  signal: AbortSignal,
  budgetMs = BUDGET_MS,
): Promise<SearchResults> {
  return new Promise((resolve, reject) => {
    const files: FileMatches[] = []
    let truncated = false
    const settle = (settled: () => void) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      settled()
    }
    const finish = () => settle(() => resolve({ files, truncated }))
    const stop = () => {
      truncated = true
      void worker.terminate()
      finish()
    }
    const timer = setTimeout(stop, budgetMs)
    worker.on('message', (found: Found) => {
      if ('truncated' in found) truncated = true
      else files.push(found)
    })
    worker.on('error', (error) => settle(() => reject(error)))
    worker.on('exit', finish)
    signal.addEventListener('abort', stop)
  })
}
