import { MAX_ASSET_BYTES } from '@co-write/shared'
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
    embed: vi.fn(async (path: string, bytes: Uint8Array) => `data:${path},${bytes.length}`),
    write: vi.fn<(path: string, bytes: Uint8Array) => Promise<void>>(async () => {}),
  }
  const pending: (() => void)[] = []
  const openPath = vi.fn<() => string | null>(() => 'docs/a.md')
  const intents = createAssetIntents({
    model: useAssets,
    repository,
    idleBytes,
    openPath,
    now: () => new Date(2026, 0, 2, 3, 4, 5),
    schedule: (task) => {
      pending.push(task)
      return () => pending.splice(pending.indexOf(task), 1)
    },
  })
  return {
    intents,
    repository,
    reads,
    live,
    pending,
    openPath,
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

  describe('adding images', () => {
    const file = (name: string, size = 3) =>
      new File([new Uint8Array(size)], name, { type: 'image/png' })
    const notice = () => useAssets.getState().state.notice

    it('stores them next to the document and gives the Markdown to insert', async () => {
      const { intents, repository } = setup()
      expect(await intents.add([file('cat.png'), file('dog.png')])).toBe(
        '![](assets/cat-20260102-030405.png)\n![](assets/dog-20260102-030405.png)',
      )
      expect(repository.write.mock.calls).toEqual([
        ['docs/assets/cat-20260102-030405.png', new Uint8Array(3)],
        ['docs/assets/dog-20260102-030405.png', new Uint8Array(3)],
      ])
      expect(notice()).toBeNull()
    })

    it('finds a free name', async () => {
      const { intents, repository, openPath } = setup()
      openPath.mockReturnValue('a.md')
      const taken = new Set<string>()
      repository.write.mockImplementation(async (path) => {
        if (taken.has(path)) {
          throw new Error("Error invoking remote method 'asset:write': Error: EEXIST: file exists")
        }
        taken.add(path)
      })
      expect(await intents.add([file('a.png'), file('a.png'), file('a.png')])).toBe(
        '![](assets/a-20260102-030405.png)\n![](assets/a-20260102-030405-2.png)\n![](assets/a-20260102-030405-3.png)',
      )
      expect(taken.size).toBe(3)
    })

    it('says so when that fails, and inserts what did work', async () => {
      const { intents, repository, pending } = setup()
      repository.write.mockRejectedValueOnce(
        new Error("Error invoking remote method 'asset:write': Error: ENOSPC: no space left"),
      )
      expect(await intents.add([file('a.png'), file('b.png')])).toBe(
        '![](assets/b-20260102-030405.png)',
      )
      expect(notice()).toBe('a.png was not added: ENOSPC: no space left')
      pending.shift()?.()
      expect(notice()).toBeNull()
    })

    it('shows the newest message for its full time', async () => {
      const { intents, repository, pending } = setup()
      repository.write.mockRejectedValue(new Error('disk full'))
      await intents.add([file('a.png')])
      await intents.add([file('b.png')])
      expect(pending).toHaveLength(1)
      expect(notice()).toBe('b.png was not added: disk full')
    })

    it('does not even read a file that is too large', async () => {
      const { intents, repository } = setup()
      const huge = file('huge.png')
      Object.defineProperty(huge, 'size', { value: MAX_ASSET_BYTES + 1 })
      huge.arrayBuffer = vi.fn()
      expect(await intents.add([huge])).toBeNull()
      expect(huge.arrayBuffer).not.toHaveBeenCalled()
      expect(repository.write).not.toHaveBeenCalled()
      expect(notice()).toBe('huge.png was not added: it is larger than 20 MB')
    })

    it('has nowhere to put them in a shared document', async () => {
      const { intents, repository, openPath } = setup()
      openPath.mockReturnValue(null)
      expect(await intents.add([file('a.png')])).toBeNull()
      expect(repository.write).not.toHaveBeenCalled()
      expect(notice()).toBe("Images in shared documents aren't stored on the server yet.")
    })

    it('passes on why main refuses them while only a single file is open', async () => {
      const { intents, repository } = setup()
      repository.write.mockRejectedValue(
        new Error(
          "Error invoking remote method 'asset:write': Error: Open the folder first to add images to it",
        ),
      )
      expect(await intents.add([file('a.png')])).toBeNull()
      expect(repository.write).toHaveBeenCalledOnce() // no other name is tried
      expect(notice()).toBe('a.png was not added: Open the folder first to add images to it')
    })

    it('keeps the message when images load, and the images when a message goes', async () => {
      const { intents, repository, answer, pending } = setup()
      repository.write.mockRejectedValue(new Error('disk full'))
      await intents.add([file('a.png')])
      intents.retain('x.png')
      await answer()
      expect(notice()).toContain('disk full')
      pending.shift()?.()
      expect(image('x.png')).toMatchObject({ status: 'ready' })
    })
  })

  it('gives an image as text, for a page that stands on its own', async () => {
    const { intents, reads } = setup()
    const image = intents.embed('img/a.png')
    reads[0]!.resolve(new Uint8Array(3))
    expect(await image).toBe('data:img/a.png,3')
    const missing = intents.embed('gone.png')
    reads[1]!.reject(new Error('ENOENT'))
    expect(await missing).toBeNull()
    expect(useAssets.getState().state.images.size).toBe(0)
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
