// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assetIntents } from '@/features/assets/intent'
import { useAssets } from '@/features/assets/model'
import { diagramIntents } from '@/features/diagrams/intent'
import { diagramKey, useDiagrams, type DiagramResult } from '@/features/diagrams/model'
import { DEFAULT_THEME } from '@/kit/themes'
import { useDocument } from '@/features/document/model'
import { editorIntents } from '@/features/editor/intent'
import { linkIntents } from '@/features/links/intent'
import { useSettings } from '@/features/settings/model'
import { viewerIntents } from '@/features/viewer/intent'
import { useViewer } from '@/features/viewer/model'
import { DEFAULT_SETTINGS } from '@/kit/settings'
import { pdfIntents } from '@/features/pdf/intent'
import { previewIntents } from './intent'
import { usePreview } from './model'
import { PreviewView } from './view'

vi.mock('hast-util-to-jsx-runtime', async (original) => {
  const real = await original<{ toJsxRuntime: typeof toJsxRuntime }>()
  return { toJsxRuntime: vi.fn(real.toJsxRuntime) }
})

const scrolledInto: string[] = []

/** jsdom has no layout, so there is nothing to observe. */
class NoObserver {
  observe() {}
  disconnect() {}
}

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

    it('goes to a line it is told to show, and takes the source along', () => {
      const scrollSource = vi.spyOn(editorIntents, 'scrollToLine').mockReturnValue()
      act(() => previewIntents.textChanged(markdown))
      act(() => previewIntents.showLine(5))
      expect(page().scrollTop).toBe(400)
      expect(scrollSource).toHaveBeenLastCalledWith(5)
      page().scrollTop = 0
      act(() => previewIntents.showLine(5))
      expect(page().scrollTop).toBe(400)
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
          kind: 'markdown',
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

  describe('an SVG file', () => {
    beforeEach(() => {
      vi.stubGlobal('ResizeObserver', NoObserver)
    })
    afterEach(() => vi.unstubAllGlobals())
    it('is shown as an image, with what is wrong with the text below it', () => {
      const go = (url: string | null, error: string | null) =>
        act(() => usePreview.getState().go({ tag: 'drawing', url, error }))
      go('data:image/svg+xml,1', null)
      const image = () => screen.queryByAltText('The open SVG file')
      expect(image()?.getAttribute('src')).toBe('data:image/svg+xml,1')
      expect(screen.queryByRole('status')).toBeNull()
      go('data:image/svg+xml,1', 'Opening and ending tag mismatch')
      expect(image()).toBeTruthy()
      expect(screen.getByRole('status').textContent).toContain('tag mismatch')
      go(null, null)
      expect(image()).toBeNull()
      expect(screen.getByText('Nothing to preview.')).toBeTruthy()
    })

    it('starts out fitting', () => {
      act(() => openSession(1))
      act(() => previewIntents.opened('svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'))
      expectFreshZoom(() => {
        openSession(2)
        previewIntents.opened('svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
      })
    })
  })

  /** The zoom belongs to a file: the next one starts out fitting. */
  function expectFreshZoom(openNext: () => void) {
    const size = { width: 30, height: 20 }
    act(() => viewerIntents.measured({ image: size, box: { width: 300, height: 300 } }))
    act(() => viewerIntents.zoomIn())
    expect(useViewer.getState().state).not.toMatchObject({ zoom: 'fit' })
    act(openNext)
    expect(useViewer.getState().state).toMatchObject({ zoom: 'fit' })
  }
  const openSession = (session: number) =>
    useDocument.setState({
      state: {
        tag: 'synced',
        session,
        ref: { kind: 'remote', docId: `d${session}` },
        title: 'Shared',
        role: 'editor',
        kind: 'markdown',
        peers: [],
      },
    })

  describe('diagrams', () => {
    const put = (source: string, result: DiagramResult) =>
      useDiagrams.setState({
        state: {
          tag: 'ready',
          results: new Map([[diagramKey('mermaid', source, DEFAULT_THEME), result]]),
        },
      })
    const drawing = { url: 'data:a', width: 30, height: 20 }
    const markdown = '# Hi\n\n```mermaid\na\n```\n'

    beforeEach(() => {
      vi.stubGlobal('IntersectionObserver', NoObserver)
      vi.stubGlobal('ResizeObserver', NoObserver)
      vi.spyOn(diagramIntents, 'request').mockReturnValue(() => {})
      act(() => openSession(1))
    })
    afterEach(() => {
      cleanup()
      vi.unstubAllGlobals()
      useDocument.setState(useDocument.getInitialState(), true)
      useDiagrams.setState(useDiagrams.getInitialState(), true)
    })

    it('are drawn in place of their code block, and enlarged on top of the page', () => {
      put('a', { status: 'ready', drawing })
      act(() => previewIntents.textChanged(markdown))
      const button = screen.getByRole('button', { name: 'Enlarge the diagram' })
      expect(button.closest<HTMLElement>('[data-line]')?.dataset['line']).toBe('3')
      fireEvent.click(button)
      const page = screen.getByRole('document', { name: 'Preview' })
      // Next to the page, or it would scroll away with it.
      expect(page.contains(screen.getByRole('dialog'))).toBe(false)
    })

    it('go to their source on a double-click on what is wrong with them', () => {
      const revealLine = vi.spyOn(editorIntents, 'revealLine').mockReturnValue()
      put('a', { status: 'failed', reason: 'oops' })
      act(() => previewIntents.textChanged(markdown))
      fireEvent.doubleClick(screen.getByText('oops'))
      expect(revealLine).toHaveBeenCalledExactlyOnceWith(3)
    })

    it('fill the column if they are a file of their own, which starts out fitting', () => {
      put('a', { status: 'ready', drawing })
      act(() => previewIntents.opened('mermaid', 'a'))
      expect(screen.getByRole('region', { name: 'Image' })).toBeTruthy()
      expect(screen.getByAltText('Mermaid diagram').getAttribute('src')).toBe('data:a')
      expectFreshZoom(() => {
        openSession(2)
        previewIntents.opened('mermaid', 'a')
      })
    })

    it('do not leave their drawing to another document', () => {
      put('a', { status: 'ready', drawing })
      act(() => previewIntents.textChanged(markdown))
      expect(screen.getByRole('img')).toBeTruthy()
      act(() => {
        openSession(2)
        previewIntents.opened('markdown', '```mermaid\nb\n```')
      })
      expect(screen.queryByRole('img')).toBeNull()
      expect(screen.getByText('Drawing…')).toBeTruthy()
    })
  })

  describe('images of the project', () => {
    const openLocal = (path: string) =>
      useDocument.setState({
        state: {
          tag: 'local',
          session: 1,
          ref: { kind: 'local', path },
          title: path,
          kind: 'markdown',
          dirty: false,
          saving: false,
          diskChanged: false,
          error: null,
        },
      })
    let near: (() => void) | null = null
    const release = vi.fn()
    let options: IntersectionObserverInit | undefined
    beforeEach(() => {
      release.mockClear()
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(
            callback: (entries: { isIntersecting: boolean }[]) => void,
            init: IntersectionObserverInit,
          ) {
            options = init
            near = () => callback([{ isIntersecting: true }])
          }
          observe() {}
          disconnect() {}
        },
      )
    })
    afterEach(() => {
      cleanup()
      vi.useRealTimers()
      vi.unstubAllGlobals()
      useDocument.setState(useDocument.getInitialState(), true)
      useAssets.setState(useAssets.getInitialState(), true)
    })

    it('load relative to the document once they come near the screen', () => {
      const retain = vi.spyOn(assetIntents, 'retain').mockReturnValue(release)
      act(() => openLocal('docs/a.md'))
      act(() => previewIntents.textChanged('![A cat](../img/my%20cat.png "Tom")'))
      expect(retain).not.toHaveBeenCalled()
      // `rootMargin` would not reach into the preview's own scrolling box.
      expect(options).toEqual({ scrollMargin: '1000px' })
      act(() => near?.())
      expect(retain).toHaveBeenCalledExactlyOnceWith('img/my cat.png')
      act(() =>
        useAssets.getState().go({
          tag: 'ready',
          notice: null,
          images: new Map([['img/my cat.png', { status: 'ready', url: 'blob:cat', bytes: 1 }]]),
        }),
      )
      const img = screen.getByRole<HTMLImageElement>('img', { name: 'A cat' })
      expect(img.getAttribute('src')).toBe('blob:cat')
      expect(img.title).toBe('Tom')
      act(() => previewIntents.clear())
      expect(release).toHaveBeenCalledOnce()
    })

    it('start out fitting when they are opened, even if they are loaded already', () => {
      vi.stubGlobal('ResizeObserver', NoObserver)
      vi.spyOn(assetIntents, 'retain').mockReturnValue(release)
      const images = ['a.png', 'b.png'].map(
        (path) => [path, { status: 'ready', url: `blob:${path}`, bytes: 1 }] as const,
      )
      act(() => useAssets.getState().go({ tag: 'ready', notice: null, images: new Map(images) }))
      act(() => previewIntents.fileOpened('a.png'))
      expectFreshZoom(() => previewIntents.fileOpened('b.png'))
    })

    it('are told from PDFs', () => {
      vi.stubGlobal('ResizeObserver', NoObserver)
      const open = vi.spyOn(pdfIntents, 'open').mockReturnValue(release)
      act(() => previewIntents.fileOpened('paper.pdf'))
      expect(open).toHaveBeenCalledExactlyOnceWith('paper.pdf')
      expect(screen.getByRole('region', { name: 'PDF' })).toBeTruthy()
    })

    it('stay on screen while typing above or next to them', () => {
      vi.useFakeTimers()
      const retain = vi.spyOn(assetIntents, 'retain').mockReturnValue(release)
      act(() => openLocal('a.md'))
      act(() => previewIntents.textChanged('![cat](cat.png)'))
      act(() => near?.())
      act(() =>
        useAssets.getState().go({
          tag: 'ready',
          notice: null,
          images: new Map([['cat.png', { status: 'ready', url: 'blob:cat', bytes: 1 }]]),
        }),
      )
      for (const text of ['new\n\n![cat](cat.png)', 'new\n\n> ![cat](cat.png) more']) {
        act(() => {
          previewIntents.textChanged(text)
          vi.runAllTimers()
        })
        expect(screen.getByText(/new/)).toBeTruthy()
        expect(screen.getByRole<HTMLImageElement>('img').getAttribute('src')).toBe('blob:cat')
        // Without waiting for the observer, or the cache might free it first.
        expect(retain.mock.calls.length - release.mock.calls.length).toBe(1)
      }
    })

    it('open their file on a click, unless they are part of a link', () => {
      const follow = vi.spyOn(linkIntents, 'follow').mockResolvedValue()
      vi.spyOn(assetIntents, 'retain').mockReturnValue(release)
      act(() => openLocal('docs/a.md'))
      act(() =>
        useAssets.getState().go({
          tag: 'ready',
          notice: null,
          images: new Map([['docs/cat.png', { status: 'ready', url: 'blob:cat', bytes: 1 }]]),
        }),
      )
      act(() => previewIntents.textChanged('![one](cat.png) [![two](cat.png)](b.md)'))
      fireEvent.click(screen.getByRole('img', { name: 'one' }))
      expect(follow).toHaveBeenLastCalledWith('cat.png')
      fireEvent.click(screen.getByRole('img', { name: 'two' }))
      expect(follow).toHaveBeenLastCalledWith('b.md')
      expect(follow).toHaveBeenCalledTimes(2)
    })

    it('say what is wrong when they cannot be shown', () => {
      vi.spyOn(assetIntents, 'retain').mockReturnValue(release)
      act(() => openLocal('a.md'))
      act(() => previewIntents.textChanged('![](gone.png) ![](../../x.png) ![](notes.txt)'))
      act(() =>
        useAssets.getState().go({
          tag: 'ready',
          notice: null,
          images: new Map([['gone.png', { status: 'failed', reason: 'ENOENT: no such file' }]]),
        }),
      )
      expect(document.querySelectorAll('img')).toHaveLength(0)
      expect(screen.getByRole('img', { name: /gone\.png/ }).title).toContain('no such file')
      expect(screen.getAllByRole('img')).toHaveLength(3)
    })

    it('are not there in shared documents yet', () => {
      act(() => previewIntents.textChanged('![A cat](cat.png)'))
      expect(screen.getByRole('img', { name: /A cat/ }).title).toContain('shared documents')
    })
  })

  it('shows svg code blocks as images, and says so while one is not valid', () => {
    act(() => previewIntents.textChanged('```svg\n<svg width="9"/>\n```'))
    const img = screen.getByRole('img', { name: 'SVG image' })
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/)
    fireEvent.error(img)
    expect(screen.getByRole('img', { name: 'SVG image' }).title).toBe('This SVG has an error.')
    vi.useFakeTimers()
    act(() => {
      previewIntents.textChanged('```svg\n<svg width="10"/>\n```')
      vi.runAllTimers()
    })
    vi.useRealTimers()
    expect(screen.getByRole('img', { name: 'SVG image' }).getAttribute('src')).toContain('10')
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
      expect(sources()).toEqual([])
      const card = screen.getByRole('img', { name: 'A cat, a remote image from img.example' })
      expect(card.textContent).toContain('A cat')
      expect(card.title).toContain('Settings')
      expect(screen.getByText('dog.png')).toBeTruthy()
    })

    it('load once allowed, over https only and without saying where from', () => {
      act(() => previewIntents.textChanged(markdown))
      allow(true)
      expect(sources()).toEqual(['https://img.example/cat.png'])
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
