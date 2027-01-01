// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettings } from '@/features/settings/model'
import { DEFAULT_SETTINGS } from '@/kit/settings'
import { PRESETS, type Theme } from '@/kit/themes'
import { diagramIntents } from './intent'
import { diagramKey, useDiagrams, type DiagramResult } from './model'
import { DiagramView, OpenDiagram } from './view'

const release = vi.fn()
/** Brings what is observed near the screen. */
let approach: (() => void)[] = []
const column = document.createElement('div')

const drawn = (name: string): DiagramResult => ({
  status: 'ready',
  drawing: { url: `data:${name}`, width: 300, height: 200 },
})
const failed = (reason: string): DiagramResult => ({ status: 'failed', reason })
const [dark, light] = PRESETS as [Theme, Theme]
const put = (source: string, result: DiagramResult, theme = dark) =>
  act(() => {
    const results = new Map(useDiagrams.getState().state.results)
    results.set(diagramKey('mermaid', source, theme.id), result)
    useDiagrams.getState().go({ tag: 'ready', results })
  })

const view = (source: string) => <DiagramView kind="mermaid" source={source} column={column} />
const image = () => screen.queryByAltText('Mermaid diagram')?.getAttribute('src')
const near = () => act(() => approach.splice(0).forEach((come) => come()))

beforeEach(() => {
  release.mockClear()
  approach = []
  document.body.append(column)
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        approach.push(() => callback([{ isIntersecting: true }]))
      }
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(diagramIntents, 'request').mockReturnValue(release)
})
afterEach(() => {
  cleanup()
  column.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useDiagrams.setState(useDiagrams.getInitialState(), true)
  useSettings.setState(useSettings.getInitialState(), true)
})

describe('DiagramView', () => {
  it('has the diagram drawn when it comes near the screen, and lets go of it', () => {
    const { unmount } = render(view('a'))
    expect(diagramIntents.request).not.toHaveBeenCalled()
    expect(screen.getByText('Drawing…')).toBeTruthy()
    near()
    expect(diagramIntents.request).toHaveBeenCalledExactlyOnceWith('mermaid', 'a', dark, false)
    put('a', drawn('a'))
    expect(image()).toBe('data:a')
    expect(screen.queryByText('Drawing…')).toBeNull()
    expect(release).not.toHaveBeenCalled()
    unmount()
    expect(release).toHaveBeenCalledOnce()
  })

  it('shows a diagram that is known already in its first render', () => {
    put('a', drawn('a'))
    render(view('a'))
    expect(image()).toBe('data:a')
    // Without waiting for the observer, or it might be forgotten first.
    expect(diagramIntents.request).toHaveBeenCalledOnce()
  })

  it('keeps the last drawing while a new one is made or fails', () => {
    const { rerender } = render(view('a'))
    near()
    put('a', drawn('a'))
    rerender(view('ab'))
    expect(diagramIntents.request).toHaveBeenLastCalledWith('mermaid', 'ab', dark, true)
    expect(release).toHaveBeenCalledOnce()
    expect(image()).toBe('data:a')
    put('ab', failed('Line 1: oops'))
    expect(image()).toBe('data:a')
    expect(screen.getByRole('status').textContent).toBe('Line 1: oops')
    // The message stays until it is known whether the next version is any better.
    rerender(view('abc'))
    expect(screen.getByRole('status').textContent).toBe('Line 1: oops')
    put('abc', drawn('abc'))
    expect(screen.queryByRole('status')).toBeNull()
    expect(image()).toBe('data:abc')
  })

  it('is drawn again at once for another theme, and stays as it was until then', () => {
    render(view('a'))
    near()
    put('a', drawn('dark'))
    const settings = { ...DEFAULT_SETTINGS, theme: light.id }
    act(() => useSettings.getState().go({ tag: 'ready', settings }))
    expect(diagramIntents.request).toHaveBeenLastCalledWith('mermaid', 'a', light, false)
    expect(release).toHaveBeenCalledOnce()
    expect(image()).toBe('data:dark')
    put('a', drawn('light'), light)
    expect(image()).toBe('data:light')
  })

  it('has only the message if there never was a drawing', () => {
    render(view('a'))
    near()
    put('a', failed('Line 1: oops'))
    expect(image()).toBeUndefined()
    expect(screen.queryByText('Drawing…')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('Line 1: oops')
  })

  describe('a closer look', () => {
    const open = () => {
      const result = render(view('a'))
      near()
      put('a', drawn('a'))
      fireEvent.click(screen.getByRole('button', { name: 'Enlarge the diagram' }))
      return result
    }
    const enlarged = () => column.querySelector('img')?.getAttribute('src')

    it('fills the column and follows the source', () => {
      const { rerender } = open()
      expect(enlarged()).toBe('data:a')
      rerender(view('ab'))
      put('ab', failed('Line 1: oops'))
      expect(enlarged()).toBe('data:a')
      expect(column.querySelector('[role=status]')?.textContent).toBe('Line 1: oops')
      rerender(view('abc'))
      put('abc', drawn('abc'))
      expect(enlarged()).toBe('data:abc')
    })

    it('ends with Escape or the button, back where it began', () => {
      open()
      const button = screen.getByRole('button', { name: 'Enlarge the diagram' })
      expect(column.contains(document.activeElement)).toBe(true)
      fireEvent.keyDown(document.activeElement!, { key: '+' })
      expect(enlarged()).toBe('data:a')
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
      expect(enlarged()).toBeUndefined()
      expect(document.activeElement).toBe(button)
      fireEvent.click(button)
      expect(enlarged()).toBe('data:a')
      fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      expect(enlarged()).toBeUndefined()
    })

    it('goes away with the diagram', () => {
      open().unmount()
      expect(enlarged()).toBeUndefined()
    })
  })
})

describe('an opened diagram file', () => {
  const file = (source: string) => <OpenDiagram kind="mermaid" source={source} />

  it('is drawn at once and follows its text', () => {
    const { rerender, container } = render(file('a'))
    expect(diagramIntents.request).toHaveBeenCalledExactlyOnceWith('mermaid', 'a', dark, false)
    expect(container.textContent).toBe('')
    put('a', drawn('a'))
    expect(image()).toBe('data:a')
    rerender(file('ab'))
    expect(image()).toBe('data:a')
    put('ab', failed('Line 1: oops'))
    expect(image()).toBe('data:a')
    expect(screen.getByRole('status').textContent).toBe('Line 1: oops')
  })

  it('says what is wrong with it if it never was right', () => {
    render(file('a'))
    put('a', failed('Line 1: oops'))
    expect(screen.getByText('Nothing to preview.')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Line 1: oops')
  })

  it('has nothing to show or to complain about while empty', () => {
    const { rerender } = render(file(' \n'))
    expect(diagramIntents.request).not.toHaveBeenCalled()
    expect(screen.getByText('Nothing to preview.')).toBeTruthy()
    rerender(file('a'))
    put('a', failed('Line 1: oops'))
    rerender(file(''))
    expect(screen.getByText('Nothing to preview.')).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
  })
})
