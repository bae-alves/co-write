// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useViewer } from './model'
import { ImageViewer, ZoomView } from './view'

let resized: (() => void) | null = null
let box = { width: 448, height: 448 }

beforeEach(() => {
  box = { width: 448, height: 448 } // 400 inside the margins
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => box.width)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => box.height)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {
        resized = null
      }
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  useViewer.setState(useViewer.getInitialState(), true)
})

/** By tag: while hidden it has no role. */
const image = () => document.querySelector('img')!
function load(width: number, height: number) {
  Object.defineProperty(image(), 'naturalWidth', { value: width, configurable: true })
  Object.defineProperty(image(), 'naturalHeight', { value: height, configurable: true })
  fireEvent.load(image())
}
const shown = () => [image().style.width, image().style.height]
const press = (key: string, init = {}) =>
  fireEvent.keyDown(screen.getByRole('region', { name: 'Image' }), { key, ...init })

describe('the image viewer', () => {
  it('fits the image, once it knows how large it is', () => {
    render(<ImageViewer src="blob:a" name="a.png" />)
    expect(image().style.visibility).toBe('hidden')
    load(800, 400)
    expect(image().style.visibility).not.toBe('hidden')
    expect(shown()).toEqual(['400px', '200px'])
    box = { width: 248, height: 448 }
    act(() => resized?.())
    expect(shown()).toEqual(['200px', '100px'])
  })

  it('zooms with the keyboard, and leaves shortcuts of the app alone', () => {
    render(<ImageViewer src="blob:a" name="a.png" />)
    load(800, 400)
    press('1')
    expect(shown()).toEqual(['800px', '400px'])
    press('+')
    expect(shown()).toEqual(['1000px', '500px'])
    press('-')
    expect(shown()).toEqual(['800px', '400px'])
    press('0', { ctrlKey: true })
    expect(shown()).toEqual(['800px', '400px'])
    press('0')
    expect(shown()).toEqual(['400px', '200px'])
  })

  it('zooms with Ctrl and the wheel, which then does not scroll', () => {
    render(<ImageViewer src="blob:a" name="a.png" />)
    load(800, 400)
    expect(fireEvent.wheel(image(), { deltaY: -100 })).toBe(true)
    expect(shown()).toEqual(['400px', '200px'])
    expect(fireEvent.wheel(image(), { deltaY: -100, ctrlKey: true })).toBe(false)
    expect(parseFloat(image().style.width)).toBeGreaterThan(400)
  })

  it('keeps what is under the pointer in place', () => {
    render(<ImageViewer src="blob:a" name="a.png" />)
    // As laid out by a browser: always from the top left corner of the page.
    vi.spyOn(image(), 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, 0, parseFloat(image().style.width), parseFloat(image().style.height)),
    )
    load(800, 400)
    const region = screen.getByRole('region', { name: 'Image' })
    fireEvent.wheel(image(), { deltaY: -100, ctrlKey: true, clientX: 300, clientY: 100 })
    const grown = parseFloat(image().style.width) / 400
    expect(region.scrollLeft).toBeCloseTo(300 * grown - 300)
    expect(region.scrollTop).toBeCloseTo(100 * grown - 100)
    // Keys have no place of their own: they keep the middle of the box, here its corner.
    const { scrollLeft } = region
    press('+')
    expect(region.scrollLeft).toBe(scrollLeft)
  })

  it('takes the focus when asked to, so that its keys work', () => {
    render(<ImageViewer src="blob:a" name="a.png" />)
    expect(document.activeElement).toBe(document.body)
    cleanup()
    render(<ImageViewer src="blob:a" name="a.png" autoFocus />)
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Image' }))
  })

  it('shows single pixels when they get large', () => {
    render(<ImageViewer src="blob:a" name="a.png" />)
    load(8, 8)
    expect(image().style.imageRendering).toBe('')
    for (let i = 0; i < 9; i++) press('+')
    expect(parseFloat(image().style.width)).toBeGreaterThan(32)
    expect(image().style.imageRendering).toBe('pixelated')
  })

  it('pans while the main button is held', () => {
    render(<ImageViewer src="blob:a" name="a.png" />)
    load(800, 400)
    const region = screen.getByRole('region', { name: 'Image' })
    region.setPointerCapture = vi.fn()
    region.hasPointerCapture = () => true
    const move = (x: number, y: number) =>
      fireEvent(region, new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true }))
    const down = (button: number) =>
      fireEvent(
        region,
        new MouseEvent('pointerdown', { clientX: 100, clientY: 100, button, bubbles: true }),
      )
    region.scrollLeft = region.scrollTop = 50
    down(2)
    move(90, 80)
    expect([region.scrollLeft, region.scrollTop]).toEqual([50, 50])
    down(0)
    move(90, 80)
    move(80, 80)
    expect([region.scrollLeft, region.scrollTop]).toEqual([70, 70])
    fireEvent(region, new MouseEvent('pointerup', { bubbles: true }))
    move(0, 0)
    expect([region.scrollLeft, region.scrollTop]).toEqual([70, 70])
  })

  it('keeps the zoom for a new version of the image', () => {
    const { rerender } = render(<ImageViewer src="blob:1" name="a.svg" />)
    load(800, 400)
    press('1')
    rerender(<ImageViewer src="blob:2" name="a.svg" />)
    load(600, 400)
    expect(shown()).toEqual(['600px', '400px'])
  })
})

describe('the zoom in the status bar', () => {
  it('is only there with an image, and switches between fitting and 100%', () => {
    render(<ZoomView />)
    expect(screen.queryByRole('button')).toBeNull()
    render(<ImageViewer src="blob:a" name="a.png" />)
    load(800, 400)
    const button = screen.getByRole('button', { name: /Zoom/ })
    expect(button.textContent).toBe('50%')
    fireEvent.click(button)
    expect(button.textContent).toBe('100%')
    expect(shown()).toEqual(['800px', '400px'])
    fireEvent.click(button)
    expect(button.textContent).toBe('50%')
  })
})
