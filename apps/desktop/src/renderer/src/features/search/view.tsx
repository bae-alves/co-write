import type { FileMatches, SearchQuery, SearchResults } from '@co-write/shared'
import { CaseSensitive, FileText, Regex, WholeWord } from 'lucide-react'
import { memo, useEffect, useRef } from 'react'
import { IconButton, ListRow, SectionHeader } from '@/components/ui/section'
import { useProject } from '@/features/project/model'
import { fileName } from '@/kit/links'
import { cn } from '@/lib/utils'
import { searchIntents } from './intent'
import { useSearch, type Search } from './model'

const OPTIONS = [
  { option: 'caseSensitive', label: 'Match case', Icon: CaseSensitive },
  { option: 'wholeWord', label: 'Whole words', Icon: WholeWord },
  { option: 'regex', label: 'Regular expression', Icon: Regex },
] as const

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

function summary({ files, truncated }: SearchResults): string {
  if (files.length === 0)
    return truncated ? 'No matches so far, but the search took too long.' : 'No matches'
  const matches = files.reduce((sum, file) => sum + file.matches.length, 0)
  const found = `${count(matches, 'match', 'matches')} in ${count(files.length, 'file')}`
  return truncated ? `${found}. There may be more.` : found
}

function Field({ query }: { query: SearchQuery }) {
  const field = useRef<HTMLInputElement>(null)
  useEffect(
    () =>
      searchIntents.attachField(() => {
        field.current?.focus()
        field.current?.select()
      }),
    [],
  )
  return (
    <div className="mx-3 flex shrink-0 items-center rounded-md bg-input pr-0.5 focus-within:ring-1 focus-within:ring-ring">
      <input
        ref={field}
        type="search"
        aria-label="Search in files"
        placeholder="Search"
        spellCheck={false}
        maxLength={1000}
        value={query.text}
        onChange={(event) => searchIntents.search({ text: event.target.value })}
        onKeyDown={(event) => event.key === 'Enter' && searchIntents.again()}
        className="h-7 min-w-0 flex-1 bg-transparent px-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {OPTIONS.map(({ option, label, Icon }) => (
        <IconButton
          key={option}
          label={label}
          aria-pressed={query[option]}
          className={cn('size-5.5', query[option] && 'bg-raised text-primary')}
          onClick={() => searchIntents.search({ [option]: !query[option] })}
        >
          <Icon />
        </IconButton>
      ))}
    </div>
  )
}

function FileResults({ path, matches }: FileMatches) {
  const name = fileName(path)
  return (
    <div
      role="group"
      aria-label={path}
      className="pb-1.5 [contain-intrinsic-size:auto_3.5rem] [content-visibility:auto]"
    >
      <p title={path} className="flex h-6.5 items-center gap-1.5 px-3 text-[13px]">
        <FileText className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{name}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {path.slice(0, -name.length - 1)}
        </span>
        <span className="text-xs text-muted-foreground">{matches.length}</span>
      </p>
      {matches.map((match) => (
        <ListRow
          key={`${match.line}:${match.col}`}
          depth={1}
          title={`${path}, line ${match.line}`}
          className="text-xs"
          onClick={() => void searchIntents.open(path, match)}
        >
          <span className="truncate whitespace-pre">
            {match.before}
            <mark className="rounded-xs bg-primary/25 text-foreground">{match.match}</mark>
            {match.after}
          </span>
        </ListRow>
      ))}
    </div>
  )
}

/** There can be thousands, so not again for every key that is typed. */
const Files = memo(({ files }: Pick<SearchResults, 'files'>) =>
  files.map((file) => <FileResults key={file.path} {...file} />),
)

function Results({ state }: { state: Search }) {
  if (state.tag === 'idle') return null
  if (state.tag === 'failed')
    return (
      <p role="alert" className="px-3 py-2 text-xs text-destructive">
        {state.error}
      </p>
    )
  const { results } = state
  return (
    <>
      <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
        {results ? summary(results) : 'Searching…'}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {results && <Files files={results.files} />}
      </div>
    </>
  )
}

/** Find in files: what is typed, and where it is. */
export function SearchView() {
  const state = useSearch((s) => s.state)
  const open = useProject((s) => s.state.tag === 'open')
  useEffect(() => searchIntents.listen(), [])
  return (
    <section aria-label="Search" className="flex min-h-0 flex-1 flex-col">
      <SectionHeader title="Search" />
      {open ? (
        <>
          <Field query={state.query} />
          <Results state={state} />
        </>
      ) : (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          Open a folder to search in its documents.
        </p>
      )}
    </section>
  )
}
