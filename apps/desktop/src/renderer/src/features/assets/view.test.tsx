// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assetIntents } from './intent'
import { useAssets, type Asset } from './model'
import { AssetNoticeView, ImageFacts, OpenImage } from './view'

const release = vi.fn()
const put = (path: string, asset: Asset) =>
  act(() =>
    useAssets.getState().go({ tag: 'ready', notice: null, images: new Map([[path, asset]]) }),
  )

beforeEach(() => {
  release.mockClear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(assetIntents, 'retain').mockReturnValue(release)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useAssets.setState(useAssets.getInitialState(), true)
})

describe('an opened image file', () => {
  it('is loaded at once and let go when another one opens', () => {
    const { rerender, unmount } = render(<OpenImage path="a.png" />)
    expect(assetIntents.retain).toHaveBeenLastCalledWith('a.png')
    put('a.png', { status: 'ready', url: 'blob:a', bytes: 1 })
    expect(screen.getByAltText('a.png').getAttribute('src')).toBe('blob:a')
    rerender(<OpenImage path="img/b.png" />)
    expect(release).toHaveBeenCalledOnce()
    expect(assetIntents.retain).toHaveBeenLastCalledWith('img/b.png')
    expect(screen.queryByRole('img')).toBeNull()
    unmount()
    expect(release).toHaveBeenCalledTimes(2)
  })

  it('says why it cannot be shown, also when it is no image after all', () => {
    render(<OpenImage path="a.png" />)
    put('a.png', { status: 'failed', reason: 'There is no file a.png' })
    expect(screen.getByRole('img', { name: 'a.png' }).title).toBe('There is no file a.png')
    put('a.png', { status: 'ready', url: 'blob:text', bytes: 1 })
    fireEvent.error(screen.getByAltText('a.png'))
    expect(screen.getByRole('img', { name: 'a.png' }).title).toBe('This file is not a valid image.')
    put('a.png', { status: 'ready', url: 'blob:fixed', bytes: 1 })
    expect(screen.getByAltText('a.png').getAttribute('src')).toBe('blob:fixed')
  })
})

describe('the facts of an image file', () => {
  it('are its type, dimensions and size', () => {
    render(<ImageFacts path="img/photo.JPG" />)
    put('img/photo.JPG', { status: 'ready', url: 'blob:a', bytes: 2048 })
    const facts = () => screen.getByRole('list', { name: 'Image' }).textContent
    expect(facts()).toBe('JPG image2 KB')
    const thumbnail = document.querySelector('img')!
    Object.defineProperties(thumbnail, {
      naturalWidth: { value: 640 },
      naturalHeight: { value: 480 },
    })
    fireEvent.load(thumbnail)
    expect(facts()).toBe('JPG image640 × 480 pixels2 KB')
  })
})

it('says in the status bar why an image was not added', () => {
  render(<AssetNoticeView />)
  expect(screen.queryByRole('alert')).toBeNull()
  act(() => useAssets.getState().go({ tag: 'ready', images: new Map(), notice: 'disk full' }))
  expect(screen.getByRole('alert').textContent).toBe('disk full')
})
