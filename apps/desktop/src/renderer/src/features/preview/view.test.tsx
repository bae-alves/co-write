// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDocument } from '@/features/document/model'
import { editorIntents } from '@/features/editor/intent'
import { linkIntents } from '@/features/links/intent'
import { useSettings } from '@/features/settings/model'
import { DEFAULT_SETTINGS } from '@/kit/settings'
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

  describe('scrolling with the source', () => {
    // jsdom has no layout: every line of source is 100 px tall here.
    const top = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetTop')
    beforeEach(() => {
      Object.defineProperty(HTMLElement.prototype, 'offsetTop', {
        configurable: true,
        get(this: HTMLElement) {
          return Number(this.dataset['line'] ?? 1) * 100 - 100 + 16
        },
      })
    })
    afterEach(() => {
      if (top) Object.defineProperty(HTMLElement.prototype, 'offsetTop', top)
    })

    const markdown = 'one\n\nthree\n\nfive\n\nseven\n'
    const page = () => screen.getByRole('document', { name: 'Preview' })
    const scrollTo = (position: number) => {
      page().scrollTop = position
      fireEvent.scroll(page())
    }

    it('shows the line at the top of the source, also between blocks', () => {
      act(() => previewIntents.textChanged(markdown))
      act(() => previewIntents.followSource(5))
      expect(page().scrollTop).toBe(400)
      act(() => previewIntents.followSource(5.5))
      expect(page().scrollTop).toBe(450)
    })

    it('moves the source when it is scrolled itself, and never its own page', () => {
      const scrollSource = vi.spyOn(editorIntents, 'scrollToLine').mockReturnValue()
      act(() => previewIntents.textChanged(markdown))
      fireEvent.wheel(page())
      const moved = vi.spyOn(page(), 'scrollTop', 'set')
      moved.mockClear()
      act(() => scrollTo(250))
      expect(scrollSource).toHaveBeenCalledExactlyOnceWith(3.5)
      expect(moved).toHaveBeenCalledExactlyOnceWith(250) // by this test
    })

    it('does not jump back when only the leader changes', () => {
      act(() => previewIntents.textChanged(markdown))
      act(() => previewIntents.revealAnchor('x'))
      page().scrollTop = 500 // the anchor, not reported yet
      act(() => previewIntents.lead('source'))
      expect(page().scrollTop).toBe(500)
    })

    it('stays at a followed anchor when the page is rendered right after', () => {
      vi.useFakeTimers()
      const scrollSource = vi.spyOn(editorIntents, 'scrollToLine').mockReturnValue()
      Element.prototype.scrollIntoView = () => (page().scrollTop = 400)
      act(() => previewIntents.textChanged(markdown + '\n# x'))
      act(() => previewIntents.revealAnchor('x'))
      expect(scrollSource).toHaveBeenCalledExactlyOnceWith(5) // without waiting for a scroll event
      act(() => {
        previewIntents.textChanged(markdown + '\n# x\n')
        vi.runAllTimers()
      })
      expect(page().scrollTop).toBe(400)
      vi.useRealTimers()
    })

    it.each(['wheel', 'pointerDown', 'keyDown'] as const)('takes the lead on %s', (event) => {
      const scrollSource = vi.spyOn(editorIntents, 'scrollToLine').mockReturnValue()
      act(() => previewIntents.textChanged(markdown))
      act(() => scrollTo(200))
      expect(scrollSource).not.toHaveBeenCalled()
      fireEvent[event](page())
      act(() => scrollTo(300))
      expect(scrollSource).toHaveBeenCalledExactlyOnceWith(4)
    })

    it('stays at the same place when the page is rendered again', () => {
      vi.useFakeTimers()
      vi.spyOn(editorIntents, 'scrollToLine').mockReturnValue()
      act(() => previewIntents.textChanged(markdown))
      fireEvent.wheel(page())
      act(() => scrollTo(400))
      page().scrollTop = 0 // as if the new page were laid out differently
      act(() => {
        previewIntents.textChanged(markdown + '\nnine')
        vi.runAllTimers()
      })
      expect(page().scrollTop).toBe(400)
      vi.useRealTimers()
    })
  })

  describe('double-click', () => {
    const markdown = '# Hello\n\n- one\n- two\n\n[a link](b.md)\n\n$$\nx\n$$\n'
    const setup = () => {
      const revealLine = vi.spyOn(editorIntents, 'revealLine').mockReturnValue()
      act(() => previewIntents.textChanged(markdown))
      return revealLine
    }

    it('goes to the source of the block', () => {
      const revealLine = setup()
      fireEvent.doubleClick(screen.getByText('Hello'))
      fireEvent.doubleClick(screen.getByText('two'))
      expect(revealLine.mock.calls).toEqual([[1], [3]])
    })

    it('works on a formula', () => {
      const revealLine = setup()
      const formula = document.querySelector('.katex-html')
      if (!formula) throw new Error('expected a formula')
      fireEvent.doubleClick(formula)
      expect(revealLine).toHaveBeenCalledExactlyOnceWith(8)
    })

    it('does nothing on links and between blocks', () => {
      const revealLine = setup()
      fireEvent.doubleClick(screen.getByText('a link'))
      fireEvent.doubleClick(screen.getByRole('article'))
      expect(revealLine).not.toHaveBeenCalled()
    })
  })

  describe('task boxes', () => {
    const open = (role: 'editor' | 'viewer') =>
      useDocument.setState({
        state: {
          tag: 'synced',
          session: 1,
          ref: { kind: 'remote', docId: 'd1' },
          title: 'Shared',
          role,
          peers: [],
        },
      })
    afterEach(() => useDocument.setState(useDocument.getInitialState(), true))

    it('toggle the task in the source', () => {
      open('editor')
      const toggle = vi.spyOn(previewIntents, 'toggleTask').mockReturnValue()
      act(() => previewIntents.textChanged('- [ ] one\n- [x] two'))
      const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'two' })
      expect(box.checked).toBe(true)
      fireEvent.click(box)
      expect(toggle).toHaveBeenCalledExactlyOnceWith(2)
    })

    it('are disabled for viewers', () => {
      act(() => open('viewer'))
      act(() => previewIntents.textChanged('- [ ] one'))
      expect(screen.getByRole<HTMLInputElement>('checkbox').disabled).toBe(true)
      act(() => open('editor'))
      expect(screen.getByRole<HTMLInputElement>('checkbox').disabled).toBe(false)
    })

    it('do not open the source on a double-click', () => {
      const revealLine = vi.spyOn(editorIntents, 'revealLine').mockReturnValue()
      act(() => previewIntents.textChanged('- [ ] one'))
      fireEvent.doubleClick(screen.getByRole('checkbox'))
      expect(revealLine).not.toHaveBeenCalled()
    })
  })

  describe('remote images', () => {
    const markdown =
      '![A cat](https://img.example/cat.png) ![](http://old.example/x/dog.png) ![](local.png)'
    const allow = (remoteImages: boolean) =>
      act(() =>
        useSettings.getState().go({
          tag: 'ready',
          settings: { ...DEFAULT_SETTINGS, remoteImages },
        }),
      )
    const sources = () =>
      [...document.querySelectorAll('img')].map((img) => img.getAttribute('src'))
    afterEach(() => useSettings.setState(useSettings.getInitialState(), true))

    it('are not requested until the user allows it; a card stands in for them', () => {
      act(() => previewIntents.textChanged(markdown))
      expect(sources()).toEqual(['local.png'])
      const card = screen.getByRole('img', { name: 'A cat, a remote image from img.example' })
      expect(card.textContent).toContain('A cat')
      expect(card.title).toContain('Settings')
      expect(screen.getByText('dog.png')).toBeTruthy()
    })

    it('load once allowed, over https only and without saying where from', () => {
      act(() => previewIntents.textChanged(markdown))
      allow(true)
      expect(sources()).toEqual(['https://img.example/cat.png', 'local.png'])
      expect(document.querySelector('img')?.getAttribute('referrerpolicy')).toBe('no-referrer')
      expect(screen.getByText('dog.png').closest<HTMLElement>('[role=img]')?.title).toContain(
        'https',
      )
    })
  })

  it('follows links instead of navigating the window', () => {
    const follow = vi.spyOn(linkIntents, 'follow').mockResolvedValue()
    act(() => previewIntents.textChanged('[**to b**](b.md#x)'))
    expect(fireEvent.click(screen.getByText('to b'))).toBe(false)
    expect(follow).toHaveBeenCalledExactlyOnceWith('b.md#x')
  })
})
