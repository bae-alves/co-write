import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPdfIntents } from './intent'
import { usePdf } from './model'

const settle = () => new Promise((resolve) => setTimeout(resolve))
const state = () => usePdf.getState().state

function fakeFile(pages = 2) {
  return {
    pages,
    ratio: 1.5,
    draw: vi.fn(async () => ({ canvas: {} as HTMLCanvasElement, ratio: 1.5 })),
    close: vi.fn(),
  }
}

/** Files are read until `answer` or `fail` settles the oldest one. */
function setup() {
  const reads: { path: string; resolve(file: object): void; reject(error: Error): void }[] = []
  const open = vi.fn(
    (path: string) =>
      new Promise<never>((resolve, reject) =>
        reads.push({ path, resolve: resolve as (file: object) => void, reject }),
      ),
  )
  return {
    intents: createPdfIntents({ model: usePdf, repository: { open } }),
    open,
    answer: async (file = fakeFile()) => {
      reads.shift()?.resolve(file)
      await settle()
      return file
    },
    fail: async (reason: string) => {
      reads.shift()?.reject(new Error(reason))
      await settle()
    },
  }
}

beforeEach(() => usePdf.setState(usePdf.getInitialState(), true))

describe('pdf intents', () => {
  it('opens a file while a view shows it', async () => {
    const { intents, open, answer } = setup()
    const close = intents.open('a.pdf')
    expect(open).toHaveBeenCalledExactlyOnceWith('a.pdf')
    expect(state()).toEqual({ tag: 'loading', path: 'a.pdf' })
    const file = await answer()
    expect(state()).toMatchObject({ tag: 'open', path: 'a.pdf', pages: 2, ratio: 1.5, zoom: 1 })
    close()
    expect(state()).toEqual({ tag: 'closed' })
    expect(file.close).toHaveBeenCalledOnce()
    close()
    expect(file.close).toHaveBeenCalledOnce()
  })

  it('says why a file does not open', async () => {
    const { intents, fail } = setup()
    const close = intents.open('a.pdf')
    await fail("Error invoking remote method 'asset:read': Error: File too large: a.pdf")
    expect(state()).toEqual({ tag: 'failed', path: 'a.pdf', reason: 'File too large: a.pdf' })
    close()
    expect(state()).toEqual({ tag: 'closed' })
  })

  it('drops a file that comes too late', async () => {
    const { intents, answer } = setup()
    intents.open('a.pdf')()
    const late = await answer()
    expect(late.close).toHaveBeenCalledOnce()
    expect(state()).toEqual({ tag: 'closed' })
  })

  it('shows the newest of two, whichever view goes away first', async () => {
    const { intents, answer } = setup()
    const closeFirst = intents.open('a.pdf')
    intents.open('b.pdf')
    closeFirst()
    expect(state()).toEqual({ tag: 'loading', path: 'b.pdf' })
    const [first, second] = [await answer(fakeFile(1)), await answer(fakeFile(7))]
    expect(state()).toMatchObject({ tag: 'open', path: 'b.pdf', pages: 7 })
    expect(first.close).toHaveBeenCalledOnce()
    expect(second.close).not.toHaveBeenCalled()
  })

  it('goes on where the reader left it, until another folder is opened', async () => {
    const { intents, answer } = setup()
    const close = intents.open('a.pdf')
    intents.scrolled(9) // nothing to scroll yet
    await answer()
    expect(state()).toMatchObject({ zoom: 1, top: 0 })
    intents.scrolled(2.5)
    intents.zoomIn()
    close()
    intents.scrolled(0)
    intents.open('b.pdf')
    await answer()
    expect(state()).toMatchObject({ zoom: 1, top: 0 })
    intents.open('a.pdf')
    await answer()
    expect(state()).toMatchObject({ zoom: 1.25, top: 2.5 })
    intents.forget()
    intents.open('a.pdf')
    await answer()
    expect(state()).toMatchObject({ zoom: 1, top: 0 })
  })

  describe('when the file changes on disk', () => {
    it('shows the new one in its place, at the same zoom', async () => {
      const { intents, answer } = setup()
      intents.open('a.pdf')
      const old = await answer()
      intents.zoomIn()
      const before = state()
      intents.changed('a.pdf')
      expect(state()).toBe(before)
      expect(old.close).not.toHaveBeenCalled()
      await answer(fakeFile(3))
      expect(old.close).toHaveBeenCalledOnce()
      expect(state()).toMatchObject({ tag: 'open', pages: 3, zoom: 1.25 })
      expect(state()).not.toMatchObject({ version: (before as { version: number }).version })
    })

    it('keeps the old one while the new one is half written', async () => {
      const { intents, answer, fail } = setup()
      intents.open('a.pdf')
      const old = await answer()
      const before = state()
      intents.changed('a.pdf')
      await fail('Invalid PDF structure')
      expect(state()).toBe(before)
      expect(old.close).not.toHaveBeenCalled()
      intents.changed('a.pdf')
      await answer(fakeFile(3))
      expect(state()).toMatchObject({ pages: 3 })
    })

    it('tries again if it did not open, and only counts the last answer', async () => {
      const { intents, answer, fail } = setup()
      intents.open('a.pdf')
      await fail('Invalid PDF structure')
      intents.changed('a.pdf')
      intents.changed('a.pdf')
      const first = await answer(fakeFile(1))
      expect(state()).toMatchObject({ tag: 'failed' })
      expect(first.close).toHaveBeenCalledOnce()
      await answer(fakeFile(2))
      expect(state()).toMatchObject({ tag: 'open', pages: 2 })
    })

    it('does nothing for other files, or once it is closed', async () => {
      const { intents, open, answer } = setup()
      const close = intents.open('a.pdf')
      await answer()
      intents.changed('b.pdf')
      close()
      intents.changed('a.pdf')
      expect(open).toHaveBeenCalledOnce()
    })
  })

  describe('drawing', () => {
    it('is left to the file', async () => {
      const { intents, answer } = setup()
      intents.open('a.pdf')
      const { signal } = new AbortController()
      expect(await intents.draw(1, 300, signal)).toBeNull()
      const file = await answer()
      expect(await intents.draw(2, 300, signal)).toMatchObject({ ratio: 1.5 })
      expect(file.draw).toHaveBeenCalledExactlyOnceWith(2, 300, signal)
    })

    it('has no result, and no error, once it is not wanted any more', async () => {
      const { intents, answer } = setup()
      intents.open('a.pdf')
      const file = await answer()
      const abort = new AbortController()
      file.draw.mockImplementation(async () => {
        abort.abort()
        throw new Error('cancelled')
      })
      expect(await intents.draw(1, 300, abort.signal)).toBeNull()
      file.draw.mockRejectedValue(new Error('bad page'))
      await expect(intents.draw(1, 300, new AbortController().signal)).rejects.toThrow('bad page')
    })

    it('fails silently when the file was closed under it', async () => {
      const { intents, answer } = setup()
      const close = intents.open('a.pdf')
      const file = await answer()
      file.draw.mockImplementation(async () => {
        close()
        throw new Error('Transport destroyed')
      })
      expect(await intents.draw(1, 300, new AbortController().signal)).toBeNull()
    })
  })

  it('zooms from half to three times the width of the column', async () => {
    const { intents, answer } = setup()
    const zoom = () => (state() as { zoom: number }).zoom
    intents.zoomIn() // nothing is open
    intents.open('a.pdf')
    await answer()
    for (let i = 0; i < 20; i++) intents.zoomIn()
    expect(zoom()).toBe(3)
    for (let i = 0; i < 20; i++) intents.zoomOut()
    expect(zoom()).toBe(0.5)
    intents.zoomBy(100)
    expect(zoom()).toBe(0.5)
    intents.zoomBy(-10)
    expect(zoom()).toBeGreaterThan(0.5)
    intents.fit()
    expect(zoom()).toBe(1)
  })
})
