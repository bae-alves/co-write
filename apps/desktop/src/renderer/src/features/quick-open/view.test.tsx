// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { quickOpenIntents } from './intent'
import { useQuickOpen, type QuickOpenItem } from './model'
import { QuickOpenDialog } from './view'

const item = (id: string, more: Partial<QuickOpenItem> = {}): QuickOpenItem => ({
  id,
  label: id,
  detail: 'docs',
  kind: 'file',
  marks: { label: [], detail: [] },
  ...more,
})

beforeEach(() => {
  useQuickOpen.setState({
    state: {
      tag: 'list',
      query: 'x',
      selected: 1,
      items: [item('a.md'), item('b.md', { marks: { label: [0, 2], detail: [1] } })],
    },
  })
  // Chromium answers with a promise, which is no way to end an effect.
  Element.prototype.scrollIntoView = vi.fn(async () => {}) as never
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('quick open dialog', () => {
  it('is a combobox that says which option is selected', () => {
    render(<QuickOpenDialog onClose={() => {}} />)
    const field = screen.getByRole('combobox')
    expect(document.activeElement).toBe(field)
    const options = screen.getAllByRole('option')
    expect(options.map((o) => o.getAttribute('aria-selected'))).toEqual(['false', 'true'])
    expect(field.getAttribute('aria-activedescendant')).toBe(options[1]!.id)
    expect([...options[1]!.querySelectorAll('mark')].map((m) => m.textContent)).toEqual([
      'b',
      'm',
      'o',
    ])
    expect(options[1]!.textContent).toBe('b.mddocs')
  })

  it('keeps the selected option in sight as the list changes', () => {
    render(<QuickOpenDialog onClose={() => {}} />)
    const scrolled = vi.mocked(Element.prototype.scrollIntoView)
    expect(scrolled.mock.contexts).toEqual([screen.getAllByRole('option')[1]])
    act(() => {
      const { state } = useQuickOpen.getState()
      useQuickOpen.setState({ state: { ...state, selected: 0 } })
    })
    expect(scrolled.mock.contexts.at(-1)).toBe(screen.getAllByRole('option')[0])
    act(() => useQuickOpen.setState({ state: { ...useQuickOpen.getState().state, items: [] } }))
    expect(screen.getByText('Nothing matches.')).toBeTruthy()
  })

  it('hands on what is typed, and the keys', () => {
    const search = vi.spyOn(quickOpenIntents, 'search').mockReturnValue()
    const move = vi.spyOn(quickOpenIntents, 'move').mockReturnValue()
    const choose = vi.spyOn(quickOpenIntents, 'choose').mockResolvedValue()
    render(<QuickOpenDialog onClose={() => {}} />)
    const field = screen.getByRole('combobox')
    fireEvent.change(field, { target: { value: 'xy' } })
    expect(search).toHaveBeenCalledExactlyOnceWith('xy')
    expect(fireEvent.keyDown(field, { key: 'ArrowDown' })).toBe(false)
    expect(fireEvent.keyDown(field, { key: 'ArrowUp' })).toBe(false)
    expect(move.mock.calls).toEqual([[1], [-1]])
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(choose).toHaveBeenLastCalledWith()
    fireEvent.click(screen.getAllByRole('option')[0]!)
    expect(choose).toHaveBeenLastCalledWith(0)
  })

  it('does not take Enter while a character is being composed', () => {
    const choose = vi.spyOn(quickOpenIntents, 'choose').mockResolvedValue()
    render(<QuickOpenDialog onClose={() => {}} />)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter', isComposing: true })
    expect(choose).not.toHaveBeenCalled()
  })

  it('closes on Escape and outside, and gives the focus back', () => {
    const onClose = vi.fn()
    const before = document.body.appendChild(document.createElement('input'))
    before.focus()
    const { unmount, container } = render(<QuickOpenDialog onClose={onClose} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.mouseDown(container.firstElementChild!)
    expect(onClose).toHaveBeenCalledTimes(2)
    fireEvent.mouseDown(screen.getByRole('combobox'))
    expect(onClose).toHaveBeenCalledTimes(2)
    unmount()
    expect(document.activeElement).toBe(before)
    before.remove()
  })

  it('says when nothing matches', () => {
    useQuickOpen.setState({ state: { tag: 'list', query: 'zz', selected: 0, items: [] } })
    render(<QuickOpenDialog onClose={() => {}} />)
    expect(screen.queryAllByRole('option')).toEqual([])
    expect(screen.getByText('Nothing matches.')).toBeTruthy()
  })
})
