import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadRemoteImages, loadServer, storeRemoteImages, storeServer } from './storage'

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
