import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadRemoteImages, loadServer, storeRemoteImages, storeServer, usedBefore } from './storage'

let dir: string
let file: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'co-write-storage-'))
  file = join(dir, 'value.json')
})
afterEach(() => rm(dir, { recursive: true }))

describe('remote images', () => {
  it('are off until they were turned on', async () => {
    expect(await loadRemoteImages(file)).toBe(false)
    await storeRemoteImages(file, true)
    expect(await loadRemoteImages(file)).toBe(true)
    await storeRemoteImages(file, false)
    expect(await loadRemoteImages(file)).toBe(false)
  })

  it.each(['', '{', 'null', '[]', '{"allowed":"yes"}', '{"allowed":1}'])(
    'stay off when the file says %j',
    async (content) => {
      await writeFile(file, content)
      expect(await loadRemoteImages(file)).toBe(false)
    },
  )
})

describe('whether the app was used before', () => {
  it('is not so on a new install, which has no folder or hardly anything in it', async () => {
    expect(usedBefore(join(dir, 'missing'))).toBe(false)
    expect(usedBefore(dir)).toBe(false)
    await writeFile(join(dir, 'SingletonLock'), '') // there before the app gets to ask
    expect(usedBefore(dir)).toBe(false)
  })

  it.each(['Dictionaries', 'doc-state'])('shows by the folder %s', async (name) => {
    await mkdir(join(dir, name))
    expect(usedBefore(dir)).toBe(true)
  })

  it.each(['recent.json', 'server.json'])('shows by the file %s', async (name) => {
    await writeFile(join(dir, name), '{}')
    expect(usedBefore(dir)).toBe(true)
  })
})

describe('server', () => {
  it('is remembered, and forgotten', async () => {
    expect(await loadServer(file)).toBeNull()
    await storeServer(file, 'https://co.example')
    expect(await loadServer(file)).toBe('https://co.example')
    await storeServer(file, null)
    expect(await loadServer(file)).toBeNull()
  })

  it.each(['', '{', 'null', '{"url":"file:///etc"}'])(
    'is none when the file says %j',
    async (c) => {
      await writeFile(file, c)
      expect(await loadServer(file)).toBeNull()
    },
  )
})
