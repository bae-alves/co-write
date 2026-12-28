// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const goTo = vi.hoisted(() => vi.fn())
vi.mock('@/features/document/intent', () => ({ documentIntents: { goTo } }))

import { useEditor } from '@/features/editor/model'
import { usePreview } from '@/features/preview/model'
import { renderMarkdown } from '@/kit/markdown'
import { OutlineView } from './view'

const show = (markdown: string) =>
  act(() =>
    usePreview.setState({
      state: {
        tag: 'rendered',
        tree: renderMarkdown(markdown),
        anchorLine: 1,
        leader: 'source',
        target: null,
      },
    }),
  )
const cursorOn = (line: number) =>
  act(() =>
    useEditor.setState({
      state: { tag: 'attached', line, col: 1, cursors: 1, selected: 0, words: 0, chars: 0 },
    }),
  )
const current = () =>
  screen.getAllByRole('button').filter((row) => row.getAttribute('aria-current') === 'true')

beforeEach(() => {
  goTo.mockClear()
  Element.prototype.scrollIntoView = vi.fn(async () => {}) as never
  usePreview.setState(usePreview.getInitialState(), true)
  useEditor.setState(useEditor.getInitialState(), true)
})
afterEach(cleanup)

describe('OutlineView', () => {
  it('lists the headings by level, and goes to the one that is clicked', () => {
    render(<OutlineView />)
    show('## One\n\ntext\n\n### Two $x^2$\n\n#\n\n## Three\n')
    const rows = screen.getAllByRole('button')
    expect(rows.map((row) => row.textContent)).toEqual(['One', 'Two x^2', '(empty)', 'Three'])
    const indent = (row: HTMLElement) => parseInt(row.style.paddingLeft)
    expect(rows.map(indent)).toEqual([24, 36, 12, 24])
    fireEvent.click(rows[1]!)
    expect(goTo).toHaveBeenCalledExactlyOnceWith({ line: 5 })
  })

  it('does not indent the highest level there is', () => {
    render(<OutlineView />)
    show('### Deep\n\n## Less\n')
    const rows = screen.getAllByRole('button')
    expect(rows.map((row) => parseInt(row.style.paddingLeft))).toEqual([24, 12])
  })

  it('marks the heading the cursor is under, and keeps it in sight', () => {
    render(<OutlineView />)
    show('# One\n')
    expect(current()).toEqual([]) // without an editor there is no cursor
    show('intro\n\n# One\n\ntext\n\n# Two\n')
    expect(current()).toEqual([])
    cursorOn(1)
    expect(current()).toEqual([])
    for (const [line, name] of [
      [3, 'One'],
      [6, 'One'],
      [7, 'Two'],
      [99, 'Two'],
    ] as const) {
      cursorOn(line)
      expect(current().map((row) => row.textContent)).toEqual([name])
    }
    const scrolled = vi.mocked(Element.prototype.scrollIntoView)
    expect(scrolled.mock.contexts).toEqual(screen.getAllByRole('button')) // once each
    show('# One\n\ntext')
    expect(current().map((row) => row.textContent)).toEqual(['One'])
  })

  it('says when there is nothing to list', () => {
    render(<OutlineView />)
    expect(screen.getByText('Open a Markdown document to see its headings.')).toBeTruthy()
    show('just text')
    expect(screen.getByText('No headings yet.')).toBeTruthy()
  })
})
