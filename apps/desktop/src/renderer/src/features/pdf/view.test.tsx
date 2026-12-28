// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pdfIntents } from './intent'
import { usePdf, type Pdf } from './model'
import type { PageDrawing } from './repository'
import { OpenPdf, PdfStatusView } from './view'

let width = 424 // 400 without the margins
let resized = () => {}
/** Tells every page whether it is near the screen. */
let seen = new Map<Element, (near: boolean) => void>()

const close = vi.fn()
const open = vi.spyOn(pdfIntents, 'open')
const draw = vi.spyOn(pdfIntents, 'draw')

beforeEach(() => {
  width = 424
  seen = new Map()
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(readonly callback: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(element: Element) {
        seen.set(element, (near) => this.callback([{ isIntersecting: near }]))
      }
      disconnect() {}
    },
  )
  close.mockClear()
  open.mockReset().mockImplementation(() => close)
  draw.mockReset().mockImplementation(async (page) => {
    const canvas = document.createElement('canvas')
    canvas.title = `drawn ${page}`
    return { canvas, ratio: page === 2 ? 0.5 : 1.5 }
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  usePdf.setState(usePdf.getInitialState(), true)
})

const file = {
  tag: 'open',
  path: 'a.pdf',
  pages: 3,
  ratio: 1.5,
  version: 1,
  zoom: 1,
  top: 0,
} as const
const show = (state: Pdf) => usePdf.setState({ state })
const page = (number: number) => screen.getByRole('img', { name: `Page ${number}` })
const near = (number: number, is = true) =>
  act(async () => seen.get(page(number).firstElementChild!)!(is))

describe('an open PDF', () => {
  it('starts out where the reader left it, once, and tells where they go', () => {
    const scrolled = vi.spyOn(pdfIntents, 'scrolled').mockImplementation(() => {})
    const { rerender } = render(<OpenPdf path="a.pdf" />)
    const region = screen.getByRole('region', { name: 'PDF' })
    fireEvent.scroll(region)
    expect(scrolled).not.toHaveBeenCalled()
    act(() => show({ ...file, top: 2.5 }))
    expect(region.scrollTop).toBe(1000)
    region.scrollTop = 600
    fireEvent.scroll(region)
    expect(scrolled).toHaveBeenCalledExactlyOnceWith(1.5)
    act(() => show({ ...file, top: 2.5, version: 2 }))
    expect(region.scrollTop).toBe(600)
    rerender(<OpenPdf path="b.pdf" />)
    act(() => show({ tag: 'loading', path: 'b.pdf' }))
    act(() => show({ ...file, path: 'b.pdf', top: 0.5 }))
    expect(region.scrollTop).toBe(200)
  })

  it('is open as long as the view is there', () => {
    const { rerender, unmount } = render(<OpenPdf path="a.pdf" />)
    expect(open).toHaveBeenCalledExactlyOnceWith('a.pdf')
    rerender(<OpenPdf path="b.pdf" />)
    expect(close).toHaveBeenCalledOnce()
    expect(open).toHaveBeenLastCalledWith('b.pdf')
    unmount()
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('has room for all pages, and draws those near the screen', async () => {
    show(file)
    render(<OpenPdf path="a.pdf" />)
    expect(screen.getAllByRole('img')).toHaveLength(3)
    expect(page(3).style).toMatchObject({ width: '400px', height: '600px' })
    expect(draw).not.toHaveBeenCalled()
    await near(2)
    expect(draw).toHaveBeenCalledExactlyOnceWith(2, 400, expect.any(AbortSignal))
    expect(page(2).querySelector('canvas')?.title).toBe('drawn 2')
    expect(page(2).style.height).toBe('200px') // its own shape
    await near(2, false)
    expect(page(2).querySelector('canvas')).toBeNull()
    expect(page(2).style.height).toBe('200px')
  })

  it('draws again for another width, zoom or version, and shows the old drawing until then', async () => {
    show(file)
    render(<OpenPdf path="a.pdf" />)
    await near(1)
    let finish: (drawing: PageDrawing) => void = () => {}
    draw.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    const old = draw.mock.calls[0]![2]
    act(() => show({ ...file, zoom: 1.5 }))
    expect(old.aborted).toBe(true)
    expect(draw).toHaveBeenLastCalledWith(1, 600, expect.any(AbortSignal))
    expect(page(1).querySelector('canvas')?.title).toBe('drawn 1')
    const canvas = document.createElement('canvas')
    await act(async () => finish({ canvas, ratio: 1.5 }))
    expect([...page(1).querySelectorAll('canvas')]).toEqual([canvas])
    width = 224
    act(() => resized())
    expect(draw).toHaveBeenLastCalledWith(1, 300, expect.any(AbortSignal))
    act(() => show({ ...file, zoom: 1.5, version: 2 }))
    expect(draw).toHaveBeenCalledTimes(4)
  })

  it('says which page is broken', async () => {
    draw.mockRejectedValue(new Error('bad'))
    show(file)
    render(<OpenPdf path="a.pdf" />)
    await near(1)
    expect(page(1).textContent).toBe('This page can’t be shown.')
    expect(page(2).textContent).toBe('')
  })

  it('zooms with the keyboard and with Ctrl and the wheel', () => {
    const zoomIn = vi.spyOn(pdfIntents, 'zoomIn')
    const zoomBy = vi.spyOn(pdfIntents, 'zoomBy')
    show(file)
    render(<OpenPdf path="a.pdf" />)
    const box = screen.getByRole('region', { name: 'PDF' })
    expect(document.activeElement).toBe(box)
    fireEvent.keyDown(box, { key: '+' })
    fireEvent.keyDown(box, { key: '+', ctrlKey: true })
    expect(zoomIn).toHaveBeenCalledOnce()
    expect(fireEvent.wheel(box, { deltaY: -10 })).toBe(true)
    expect(fireEvent.wheel(box, { deltaY: -10, ctrlKey: true })).toBe(false)
    expect(zoomBy).toHaveBeenCalledExactlyOnceWith(-10)
  })

  it('keeps the middle of the page in the middle', () => {
    show(file)
    render(<OpenPdf path="a.pdf" />)
    const box = screen.getByRole('region', { name: 'PDF' })
    vi.spyOn(box, 'clientHeight', 'get').mockReturnValue(200)
    box.scrollTop = 900
    act(() => show({ ...file, zoom: 2 }))
    expect(box.scrollTop).toBe(1900)
  })

  it('keeps the top where it is when the column gets wider or narrower', () => {
    width = 224
    render(<OpenPdf path="a.pdf" />)
    const box = screen.getByRole('region', { name: 'PDF' })
    vi.spyOn(box, 'clientHeight', 'get').mockReturnValue(200)
    act(() => show({ ...file, top: 2.5 }))
    expect(box.scrollTop).toBe(500)
    width = 424 // as when the tab is shown again and its column takes the place of the source
    act(() => resized())
    expect(box.scrollTop).toBe(1000)
    width = 224
    act(() => resized())
    expect(box.scrollTop).toBe(500)
  })

  it('says that it is opening, or why it does not open', () => {
    show({ tag: 'loading', path: 'a.pdf' })
    render(<OpenPdf path="a.pdf" />)
    expect(screen.getByRole('status').textContent).toBe('Opening a.pdf…')
    act(() => show({ tag: 'failed', path: 'a.pdf', reason: 'Invalid PDF structure' }))
    expect(screen.getByRole('alert').textContent).toBe(
      'a.pdf can’t be shown: Invalid PDF structure',
    )
  })
})

describe('the status bar', () => {
  it('has the number of pages and the zoom, which a click resets', () => {
    const { container } = render(<PdfStatusView />)
    expect(container.textContent).toBe('')
    act(() => show({ ...file, zoom: 1.5 }))
    expect(container.textContent).toBe('3 pages150%')
    fireEvent.click(screen.getByRole('button', { name: 'Zoom' }))
    expect(container.textContent).toBe('3 pages100%')
    act(() => show({ ...file, pages: 1 }))
    expect(container.textContent).toContain('1 page1')
  })
})
