import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAssetIntents } from './intent'
import { useAssets } from './model'

const settle = () => new Promise((resolve) => setTimeout(resolve))

/** Reads wait until `answer` or `fail` settles the oldest one. */
function setup({ idleBytes = 100 } = {}) {
  const reads: { path: string; resolve(bytes: Uint8Array): void; reject(error: Error): void }[] = []
  const live = new Set<string>()
  let count = 0
  const repository = {
    read: vi.fn(
      (path: string) =>
        new Promise<Uint8Array>((resolve, reject) => reads.push({ path, resolve, reject })),
    ),
    publish: vi.fn((path: string) => {
      const url = `blob:${path}#${++count}`
      live.add(url)
      return url
    }),
    revoke: vi.fn((url: string) => void live.delete(url)),
  }
  const intents = createAssetIntents({ model: useAssets, repository, idleBytes })
  return {
    intents,
    repository,
    reads,
    live,
    answer: async (size = 10) => {
      reads.shift()?.resolve(new Uint8Array(size))
      await settle()
    },
    fail: async (message: string) => {
      reads.shift()?.reject(new Error(message))
      await settle()
    },
  }
}

const image = (path: string) => useAssets.getState().state.images.get(path)

beforeEach(() => {
  useAssets.setState(useAssets.getInitialState(), true)
})

describe('asset intents', () => {
  it('loads an image once, however many views show it', async () => {
    const { intents, repository, answer } = setup()
    intents.retain('a.png')
    intents.retain('a.png')
    expect(image('a.png')).toEqual({ status: 'loading' })
    await answer()
    intents.retain('a.png')
    expect(image('a.png')).toEqual({ status: 'ready', url: 'blob:a.png#1', bytes: 10 })
    expect(repository.read).toHaveBeenCalledOnce()
  })

  it('keeps an image nobody shows any more, so it does not flicker when it comes back', async () => {
    const { intents, repository, answer, live } = setup()
    const release = intents.retain('a.png')
    await answer()
    release()
    expect(live.size).toBe(1)
    intents.retain('a.png')
    expect(image('a.png')).toMatchObject({ status: 'ready' })
    expect(repository.read).toHaveBeenCalledOnce()
  })

  it('frees the images idle longest beyond the cap, and never a visible one', async () => {
    const { intents, answer, live } = setup({ idleBytes: 100 })
    const shown = intents.retain('shown.png')
    await answer(500)
    for (const path of ['1.png', '2.png', '3.png']) {
      const release = intents.retain(path)
      await answer(40)
      release()
      await settle()
    }
    expect([...live]).toEqual(['blob:shown.png#1', 'blob:2.png#3', 'blob:3.png#4'])
    expect(image('1.png')).toBeUndefined()
    shown() // larger than the cap on its own
    await settle()
    expect([...live]).toEqual([])
  })

  it('counts a view once, even if it lets go twice', async () => {
    const { intents, answer, live } = setup({ idleBytes: 0 })
    const first = intents.retain('a.png')
    const second = intents.retain('a.png')
    await answer()
    first()
    first()
    await settle()
    expect(live.size).toBe(1)
    second()
    await settle()
    expect(live.size).toBe(0)
  })

  it('keeps an image whose view is replaced by another in the same go', async () => {
    const { intents, repository, answer, live } = setup({ idleBytes: 0 })
    const release = intents.retain('a.png')
    await answer()
    release()
    const again = intents.retain('a.png')
    await settle()
    expect(live.size).toBe(1)
    expect(repository.read).toHaveBeenCalledOnce()
    again()
    await settle()
    expect(live.size).toBe(0)
  })

  it('says why an image cannot be shown, and tries again for the next view', async () => {
    const { intents, repository, fail } = setup()
    const release = intents.retain('gone.png')
    await fail("Error invoking remote method 'asset:read': Error: ENOENT: no such file")
    expect(image('gone.png')).toEqual({ status: 'failed', reason: 'ENOENT: no such file' })
    release()
    await settle()
    expect(image('gone.png')).toBeUndefined()
    intents.retain('gone.png')
    expect(repository.read).toHaveBeenCalledTimes(2)
  })

  describe('when a file changes', () => {
    it('shows the old image until the new one is there, then frees it', async () => {
      const { intents, answer, live } = setup()
      intents.retain('a.png')
      await answer()
      intents.changed('a.png')
      expect(image('a.png')).toMatchObject({ url: 'blob:a.png#1' })
      await answer(20)
      expect(image('a.png')).toEqual({ status: 'ready', url: 'blob:a.png#2', bytes: 20 })
      expect([...live]).toEqual(['blob:a.png#2'])
    })

    it('shows an image that was missing', async () => {
      const { intents, answer, fail } = setup()
      intents.retain('new.png')
      await fail('ENOENT')
      intents.changed('new.png')
      await answer()
      expect(image('new.png')).toMatchObject({ status: 'ready' })
    })

    it('drops an image that was deleted', async () => {
      const { intents, answer, fail, live } = setup()
      intents.retain('a.png')
      await answer()
      intents.changed('a.png')
      await fail('ENOENT')
      expect(image('a.png')).toEqual({ status: 'failed', reason: 'ENOENT' })
      expect(live.size).toBe(0)
    })

    it('ignores files it never loaded', () => {
      const { intents, repository } = setup()
      intents.changed('other.png')
      expect(repository.read).not.toHaveBeenCalled()
    })

    it('forgets an idle image rather than loading it for nobody', async () => {
      const { intents, repository, answer, live } = setup()
      intents.retain('a.png')()
      await answer()
      intents.retain('a.png')()
      intents.changed('a.png')
      expect(repository.read).toHaveBeenCalledOnce()
      expect(live.size).toBe(0)
    })

    it('takes only the newest answer when reads overtake each other', async () => {
      const { intents, reads, repository, live } = setup()
      intents.retain('a.png')
      intents.changed('a.png')
      intents.changed('a.png')
      const [first, second, third] = reads
      third?.resolve(new Uint8Array(3))
      await Promise.resolve()
      first?.resolve(new Uint8Array(1))
      second?.reject(new Error('gone'))
      await settle()
      expect(image('a.png')).toMatchObject({ status: 'ready', bytes: 3 })
      expect(repository.publish).toHaveBeenCalledOnce()
      expect(live.size).toBe(1)
    })
  })

  describe('clear', () => {
    it('frees everything, also what is still loading', async () => {
      const { intents, answer, live, repository } = setup()
      const release = intents.retain('a.png')
      await answer()
      intents.retain('b.png')
      intents.clear()
      expect(useAssets.getState().state.images.size).toBe(0)
      await answer()
      expect(live.size).toBe(0)
      expect(repository.publish).toHaveBeenCalledOnce()
      release() // a view of the old folder going away
      expect(useAssets.getState().state.images.size).toBe(0)
    })

    it('keeps an image of the new folder when a view of the old one lets go', async () => {
      const { intents, answer, live } = setup({ idleBytes: 0 })
      const old = intents.retain('a.png')
      await answer()
      intents.clear()
      intents.retain('a.png')
      await answer()
      old()
      await settle()
      expect(live.size).toBe(1)
      expect(image('a.png')).toMatchObject({ status: 'ready' })
    })
  })

  it('does not publish an image nobody waits for any more when there is no room for it', async () => {
    const { intents, answer, live } = setup({ idleBytes: 5 })
    intents.retain('a.png')()
    await answer(10)
    expect(live.size).toBe(0)
    expect(image('a.png')).toBeUndefined()
  })
})
