import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openRecent } from './recent'

let home: string
let file: string
const folder = async (name: string) => {
  await mkdir(join(home, name), { recursive: true })
  return join(home, name)
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'co-write-recent-')))
  file = join(home, 'recent.json')
})
afterEach(() => rm(home, { recursive: true, force: true }))

const open = (changed = () => {}) => openRecent(file, { home, changed })
const names = async (recent: Awaited<ReturnType<typeof open>>) =>
  (await recent.list()).map(({ name }) => name)

describe('recent folders', () => {
  it('are listed with the last opened first, each once', async () => {
    const recent = await open()
    expect(await recent.list()).toEqual([])
    for (const name of ['a', 'b/notes', 'a', 'c']) await recent.add(await folder(name))
    expect(await names(recent)).toEqual(['c', 'a', 'notes'])
    expect((await recent.list()).map(({ path }) => path)).toEqual(['~/c', '~/a', '~/b/notes'])
  })

  it('are found again by their id, and only those', async () => {
    const recent = await open()
    const a = await folder('a')
    await recent.add(a)
    const [{ id }] = (await recent.list()) as unknown as [{ id: string }]
    expect(id).toMatch(/^[0-9a-f]{16}$/)
    expect(await recent.find(id)).toBe(a)
    expect(await recent.find('0123456789abcdef')).toBeNull()
  })

  it('are still there next time', async () => {
    const first = await open()
    await first.add(await folder('a'))
    await first.add(await folder('b'))
    expect(await names(await open())).toEqual(['b', 'a'])
  })

  it('are ten at most', async () => {
    const recent = await open()
    for (let i = 1; i <= 12; i++) await recent.add(await folder(`f${i}`))
    expect(await names(recent)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3].map((i) => `f${i}`))
  })

  it('are left out while they are gone, and come back', async () => {
    const recent = await open()
    const drive = await folder('drive')
    await recent.add(drive)
    await recent.add(await folder('a'))
    const [, { id }] = (await recent.list()) as [unknown, { id: string }]
    await rm(drive, { recursive: true })
    expect(await names(recent)).toEqual(['a'])
    expect(await recent.find(id)).toBeNull()
    await writeFile(drive, 'a file now')
    expect(await names(recent)).toEqual(['a'])
    await rm(drive)
    await folder('drive')
    expect(await names(await open())).toEqual(['a', 'drive'])
  })

  it('are the same folder through a link', async () => {
    const recent = await open()
    await symlink(await folder('a'), join(home, 'link'))
    await recent.add(join(home, 'link'))
    await recent.add(join(home, 'a'))
    expect((await recent.list()).map(({ path }) => path)).toEqual(['~/a'])
  })

  it('outside the home folder show their whole path', async () => {
    const recent = await openRecent(file, { home: join(home, 'me'), changed: () => {} })
    await recent.add(await folder('mean'))
    expect(await recent.list()).toMatchObject([{ path: join(home, 'mean') }])
  })

  it('are written in the order they were opened, also when at once', async () => {
    const recent = await open()
    const all = await Promise.all(['a', 'b', 'c', 'd'].map(folder))
    await Promise.all(all.map((path) => recent.add(path)))
    expect(await names(recent)).toEqual(['d', 'c', 'b', 'a'])
    expect(await names(await open())).toEqual(['d', 'c', 'b', 'a'])
  })

  it('say when the list is another one', async () => {
    const changed = vi.fn()
    const recent = await open(changed)
    const a = await folder('a')
    await recent.add(a)
    expect(changed).toHaveBeenCalledOnce()
    await recent.add(a)
    expect(changed).toHaveBeenCalledOnce()
    await recent.add(join(home, 'missing'))
    expect(changed).toHaveBeenCalledOnce()
  })

  it.each(['', '{', 'null', '[]', '{"folders":"x"}', '{"folders":[1]}'])(
    'start over when the file says %j',
    async (content) => {
      await writeFile(file, content)
      const recent = await open()
      expect(await recent.list()).toEqual([])
      await recent.add(await folder('a'))
      expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ folders: [join(home, 'a')] })
    },
  )

  it('are remembered until the app quits if they can’t be written', async () => {
    const recent = await openRecent(join(await folder('a'), 'recent.json'), {
      home,
      changed: () => {},
    })
    await rm(join(home, 'a'), { recursive: true })
    await writeFile(join(home, 'a'), 'not a folder')
    await recent.add(await folder('b'))
    expect(await names(recent)).toEqual(['b'])
  })
})
