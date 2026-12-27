// @vitest-environment jsdom
import type { SearchMatch, SearchQuery } from '@co-write/shared'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const intents = vi.hoisted(() => ({
  search: vi.fn(),
  again: vi.fn(),
  open: vi.fn(),
  listen: vi.fn(() => () => {}),
  attachField: vi.fn<(focus: () => void) => () => void>(() => () => {}),
}))
vi.mock('./intent', () => ({ searchIntents: intents }))

import { useProject } from '@/features/project/model'
import { useSearch, type Search } from './model'
import { SearchView } from './view'

const query: SearchQuery = { text: 'hi', regex: false, caseSensitive: true, wholeWord: false }
const match = (line: number, change: Partial<SearchMatch> = {}): SearchMatch => ({
  line,
  col: 1,
  length: 2,
  before: 'say ',
  match: 'hi',
  after: ' there',
  ...change,
})
const show = (state: Search) => {
  useSearch.setState({ state })
  render(<SearchView />)
}
const status = () => screen.getByRole('status').textContent

beforeEach(() => {
  vi.clearAllMocks()
  useProject.setState(useProject.getInitialState(), true)
  useProject.setState({
    state: { tag: 'open', name: 'n', tree: [], file: null, collapsed: [], error: null },
  })
})
afterEach(cleanup)

describe('SearchView', () => {
  it('hands on what is typed and which options are chosen', () => {
    show({ tag: 'idle', query })
    const field = screen.getByRole('searchbox', { name: 'Search in files' })
    fireEvent.change(field, { target: { value: 'hill' } })
    expect(intents.search).toHaveBeenLastCalledWith({ text: 'hill' })
    const option = (name: string) => screen.getByRole('button', { name })
    expect(option('Match case').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(option('Match case'))
    expect(intents.search).toHaveBeenLastCalledWith({ caseSensitive: false })
    fireEvent.click(option('Whole words'))
    expect(intents.search).toHaveBeenLastCalledWith({ wholeWord: true })
    fireEvent.click(option('Regular expression'))
    expect(intents.search).toHaveBeenLastCalledWith({ regex: true })
    fireEvent.keyDown(field, { key: 'a' })
    expect(intents.again).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(intents.again).toHaveBeenCalledOnce()
  })

  it('lists the matches by file, and opens the one that is clicked', () => {
    const second = match(12)
    show({
      tag: 'results',
      query,
      results: {
        files: [
          { path: 'docs/a.md', matches: [match(3), second] },
          { path: 'b.md', matches: [match(1, { before: '', after: '' })] },
        ],
        truncated: false,
      },
    })
    expect(status()).toBe('3 matches in 2 files')
    const files = screen.getAllByRole('group')
    expect(files.map((file) => file.getAttribute('aria-label'))).toEqual(['docs/a.md', 'b.md'])
    const [, row] = within(files[0]!).getAllByRole('button')
    expect(row!.textContent).toBe('say hi there')
    expect(row!.querySelector('mark')?.textContent).toBe('hi')
    expect(row!.title).toBe('docs/a.md, line 12')
    fireEvent.click(row!)
    expect(intents.open).toHaveBeenCalledExactlyOnceWith('docs/a.md', second)
  })

  it('says how much it found, and if that may not be all', () => {
    const files = [{ path: 'b.md', matches: [match(1)] }]
    show({ tag: 'results', query, results: { files, truncated: false } })
    expect(status()).toBe('1 match in 1 file')
    const now = (state: Search) => act(() => useSearch.setState({ state }))
    now({ tag: 'results', query, results: { files, truncated: true } })
    expect(status()).toBe('1 match in 1 file. There may be more.')
    now({ tag: 'results', query, results: { files: [], truncated: true } })
    expect(status()).toBe('No matches so far, but the search took too long.')
    now({ tag: 'results', query, results: { files: [], truncated: false } })
    expect(status()).toBe('No matches')
    now({ tag: 'searching', query, results: null })
    expect(status()).toBe('Searching…')
    now({ tag: 'searching', query, results: { files, truncated: false } })
    expect(status()).toBe('1 match in 1 file')
    now({ tag: 'failed', query, error: 'Not a regular expression: Nothing to repeat' })
    expect(screen.getByRole('alert').textContent).toBe(
      'Not a regular expression: Nothing to repeat',
    )
    expect(screen.queryByRole('group')).toBeNull()
  })

  it('needs an open folder or file', () => {
    useProject.setState({ state: { tag: 'none', error: null, recent: [] } })
    show({ tag: 'idle', query })
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.getByText('Open a folder to search in its documents.')).toBeTruthy()
  })

  it('lets its field be focused, with the text selected to type over', () => {
    show({ tag: 'idle', query })
    const field = screen.getByRole<HTMLInputElement>('searchbox')
    act(() => intents.attachField.mock.lastCall![0]())
    expect(document.activeElement).toBe(field)
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 2])
  })
})
