// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { linkIntents } from '@/features/links/intent'
import { previewIntents } from './intent'
import { PreviewView } from './view'

vi.mock('hast-util-to-jsx-runtime', async (original) => {
  const real = await original<{ toJsxRuntime: typeof toJsxRuntime }>()
  return { toJsxRuntime: vi.fn(real.toJsxRuntime) }
})

const scrolledInto: string[] = []

beforeEach(() => {
  scrolledInto.length = 0
  Element.prototype.scrollTo = () => {}
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledInto.push(this.id)
  }
  render(<PreviewView />)
})
afterEach(() => {
  act(() => previewIntents.clear())
  cleanup()
  vi.restoreAllMocks()
})

describe('PreviewView', () => {
  it('renders the document', () => {
    expect(screen.getByText('Nothing to preview.')).toBeTruthy()
    act(() => previewIntents.textChanged('# Hello\n\nworld'))
    expect(screen.getByRole('heading', { name: 'Hello' })).toBeTruthy()
  })

  it('does not build the page again when only the scroll position changes', () => {
    act(() => previewIntents.textChanged('# Hello\n\nworld'))
    vi.mocked(toJsxRuntime).mockClear()
    act(() => previewIntents.followSource(3))
    act(() => previewIntents.revealAnchor('hello'))
    expect(toJsxRuntime).not.toHaveBeenCalled()
    expect(scrolledInto).toEqual(['user-content-hello'])
  })

  it('follows links instead of navigating the window', () => {
    const follow = vi.spyOn(linkIntents, 'follow').mockResolvedValue()
    act(() => previewIntents.textChanged('[**to b**](b.md#x)'))
    expect(fireEvent.click(screen.getByText('to b'))).toBe(false)
    expect(follow).toHaveBeenCalledExactlyOnceWith('b.md#x')
  })
})
