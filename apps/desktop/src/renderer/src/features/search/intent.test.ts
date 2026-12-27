import type { OpenText, SearchMatch, SearchQuery, SearchResults } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSearchIntents } from './intent'
import { useSearch } from './model'

const match: SearchMatch = { line: 3, col: 5, length: 2, before: 'a ', match: 'hi', after: '' }
const found = (path: string): SearchResults => ({
  files: [{ path, matches: [match] }],
  truncated: false,
})
const plain = { regex: false, caseSensitive: false, wholeWord: false }

function setup() {
  const pending: { task: () => void; ms: number }[] = []
  const answers: { resolve: (r: SearchResults) => void; reject: (e: Error) => void }[] = []
  const search = vi.fn<(query: SearchQuery, open: OpenText | null) => Promise<SearchResults>>(
    () => new Promise((resolve, reject) => answers.push({ resolve, reject })),
  )
  let open: OpenText | null = null
  let project: (open: boolean) => void = () => {}
  const openFile = vi.fn(async () => {})
  const showView = vi.fn()
  const intents = createSearchIntents({
    model: useSearch,
    repository: { search },
    openText: () => open,
    openFile,
    showView,
    onProject: (listener) => {
      project = listener
      return () => (project = () => {})
    },
    schedule: (task, ms) => {
      const entry = { task, ms }
      pending.push(entry)
      return () => void (pending.includes(entry) && pending.splice(pending.indexOf(entry), 1))
    },
  })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  return {
    intents,
    search,
    openFile,
    showView,
    pending,
    flush: () => pending.splice(0).forEach(({ task }) => task()),
    /** Answers the search that was started as number `index`. */
    answer: async (index: number, results: SearchResults) => {
      answers[index]!.resolve(results)
      await settle()
    },
    fail: async (index: number, message: string) => {
      answers[index]!.reject(new Error(message))
      await settle()
    },
    onScreen: (text: OpenText | null) => void (open = text),
    project: (isOpen: boolean) => project(isOpen),
  }
}
const state = () => useSearch.getState().state

beforeEach(() => {
  useSearch.setState(useSearch.getInitialState(), true)
})

describe('search intents', () => {
  it('searches once typing pauses, with the open document as it is by then', async () => {
    const { intents, search, pending, flush, answer, onScreen } = setup()
    intents.search({ text: 'h' })
    intents.search({ text: 'hi' })
    expect(state()).toMatchObject({ tag: 'searching', query: { text: 'hi' }, results: null })
    expect(pending).toHaveLength(1)
    onScreen({ path: 'a.md', content: 'hi' })
    flush()
    expect(search.mock.calls).toEqual([
      [
        { text: 'hi', ...plain },
        { path: 'a.md', content: 'hi' },
      ],
    ])
    await answer(0, found('a.md'))
    expect(state()).toEqual({
      tag: 'results',
      query: { text: 'hi', ...plain },
      results: found('a.md'),
    })
  })

  it('keeps showing the last results until there are new ones', async () => {
    const { intents, flush, answer } = setup()
    intents.search({ text: 'a' })
    flush()
    await answer(0, found('a.md'))
    intents.search({ text: 'ab' })
    expect(state()).toMatchObject({ tag: 'searching', results: found('a.md') })
    intents.search({ text: 'abc' })
    flush()
    expect(state()).toMatchObject({ tag: 'searching', results: found('a.md') })
    await answer(1, found('b.md'))
    expect(state()).toMatchObject({ tag: 'results', results: found('b.md') })
  })

  it('drops an answer to an older question, whenever it comes', async () => {
    const { intents, flush, answer, fail } = setup()
    intents.search({ text: 'a' })
    flush()
    intents.search({ text: 'ab' }) // not even asked yet
    await answer(0, found('old.md'))
    expect(state()).toMatchObject({ tag: 'searching', results: null })
    flush()
    intents.again()
    await fail(1, 'late')
    expect(state()).toMatchObject({ tag: 'searching' })
    await answer(2, found('new.md'))
    expect(state()).toMatchObject({ tag: 'results', results: found('new.md') })
  })

  it('searches again when an option changes', () => {
    const { intents, flush, search } = setup()
    intents.search({ text: 'a' })
    intents.search({ wholeWord: true })
    flush()
    expect(search.mock.calls).toEqual([[{ text: 'a', ...plain, wholeWord: true }, null]])
  })

  it('searches right away when asked to', async () => {
    const { intents, pending, search } = setup()
    intents.again()
    expect(search).not.toHaveBeenCalled() // there is nothing to look for
    intents.search({ text: 'a' })
    intents.again()
    expect(search).toHaveBeenCalledOnce()
    expect(pending).toEqual([])
  })

  it('has nothing to show without a text, but keeps the options', async () => {
    const { intents, pending, flush, answer } = setup()
    intents.search({ text: 'a', regex: true })
    flush()
    intents.search({ text: '' })
    expect(pending).toEqual([])
    await answer(0, found('a.md'))
    expect(state()).toEqual({ tag: 'idle', query: { ...plain, regex: true, text: '' } })
  })

  it('says why it failed, and goes on after that', async () => {
    const { intents, flush, fail, answer } = setup()
    intents.search({ text: '(', regex: true })
    flush()
    await fail(0, 'Not a regular expression: Unterminated group')
    expect(state()).toMatchObject({
      tag: 'failed',
      query: { text: '(' },
      error: 'Not a regular expression: Unterminated group',
    })
    intents.search({ text: '(a)' })
    flush()
    await answer(1, found('a.md'))
    expect(state()).toMatchObject({ tag: 'results' })
  })

  it('opens a file at a match, and selects it', async () => {
    const { intents, openFile } = setup()
    await intents.open('docs/a.md', match)
    expect(openFile).toHaveBeenCalledExactlyOnceWith('docs/a.md', {
      line: 3,
      match: { col: 5, length: 2 },
    })
  })

  it('shows its view, then puts the cursor in the field', () => {
    const { intents, showView, flush, pending } = setup()
    const focus = vi.fn()
    const detach = intents.attachField(focus)
    intents.show()
    expect(showView).toHaveBeenCalledOnce()
    expect(focus).not.toHaveBeenCalled() // the field may still be hidden
    expect(pending[0]!.ms).toBe(0)
    flush()
    expect(focus).toHaveBeenCalledOnce()
    const next = vi.fn()
    intents.attachField(next)
    detach() // of the one before
    intents.show()
    flush()
    expect([focus, next].map(({ mock }) => mock.calls.length)).toEqual([1, 1])
  })

  it('searches the folder that is opened next for the same', async () => {
    const { intents, search, flush, answer, project } = setup()
    const stop = intents.listen()
    project(true)
    expect(search).not.toHaveBeenCalled()
    intents.search({ text: 'a' })
    flush()
    project(false)
    await answer(0, found('left.md'))
    expect(state()).toEqual({ tag: 'idle', query: { text: 'a', ...plain } })
    project(true)
    expect(search).toHaveBeenCalledTimes(2)
    await answer(1, found('next.md'))
    expect(state()).toMatchObject({ tag: 'results', results: found('next.md') })
    stop()
    project(false)
    expect(state()).toMatchObject({ tag: 'results' })
  })

  it('waits for a folder before it searches', () => {
    const { intents, search, pending, project } = setup()
    intents.listen()
    intents.search({ text: 'a' })
    project(false)
    expect(pending).toEqual([])
    expect(search).not.toHaveBeenCalled()
  })
})
