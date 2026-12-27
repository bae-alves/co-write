import {
  link,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { moveFile } from './move'

let dir: string
const at = (name: string) => join(dir, name)
const files = async () => (await readdir(dir)).sort()

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'co-write-move-'))
  await writeFile(at('a.md'), 'a')
  await writeFile(at('b.md'), 'b')
})

afterEach(() => rm(dir, { recursive: true, force: true }))

/** What drives without hard links answer (FAT, some network shares). */
const unsupported = (code: string) => async () => {
  throw Object.assign(new Error(code), { code })
}

describe.each([
  ['with hard links', link],
  ['on drives without them (EPERM)', unsupported('EPERM')],
  ['on drives without them (ENOTSUP)', unsupported('ENOTSUP')],
  ['on drives without them (ENOSYS)', unsupported('ENOSYS')],
])('moving a file %s', (_name, hardLink) => {
  it('gives the same file another name', async () => {
    const { ino } = await stat(at('a.md'))
    await moveFile(at('a.md'), at('c.md'), hardLink)
    expect(await files()).toEqual(['b.md', 'c.md'])
    expect(await stat(at('c.md'))).toMatchObject({ ino, nlink: 1 })
  })

  it('never replaces one', async () => {
    await expect(moveFile(at('a.md'), at('b.md'), hardLink)).rejects.toMatchObject({
      code: 'EEXIST',
    })
    expect(await files()).toEqual(['a.md', 'b.md'])
    expect(await readFile(at('b.md'), 'utf8')).toBe('b')
  })

  it('has one winner when two files are moved to the same name at once', async () => {
    for (let round = 0; round < 20; round++) {
      await writeFile(at('a.md'), 'a')
      await writeFile(at('b.md'), 'b')
      const results = await Promise.allSettled([
        moveFile(at('a.md'), at('c.md'), hardLink),
        moveFile(at('b.md'), at('c.md'), hardLink),
      ])
      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
      const [won, lost] = results[0]!.status === 'fulfilled' ? ['a', 'b'] : ['b', 'a']
      expect(await files()).toEqual(['c.md', `${lost}.md`].sort())
      expect(await readFile(at('c.md'), 'utf8')).toBe(won)
      expect(await readFile(at(`${lost}.md`), 'utf8')).toBe(lost)
      await rm(at('c.md'))
    }
  })

  it('leaves nothing behind when there is no such file', async () => {
    await expect(moveFile(at('x.md'), at('c.md'), hardLink)).rejects.toMatchObject({
      code: 'ENOENT',
    })
    expect(await files()).toEqual(['a.md', 'b.md'])
  })
})

it('keeps the last copy when the old one is deleted meanwhile', async () => {
  await moveFile(at('a.md'), at('c.md'), async (from, to) => {
    await link(from, to)
    await rm(from)
  })
  expect(await files()).toEqual(['b.md', 'c.md'])
})

it('does not leave a second one when the old one can’t be removed', async () => {
  const moved = moveFile(at('a.md'), at('c.md'), async (from, to) => {
    await link(from, to)
    await rename(from, at('a')) // and a folder, which can't be unlinked, in its place
    await mkdir(from)
  })
  await expect(moved).rejects.toThrow()
  expect(await files()).toEqual(['a', 'a.md', 'b.md'])
})

it('reports what else goes wrong', async () => {
  await mkdir(at('sub'))
  await expect(moveFile(at('a.md'), at('sub/a.md'), unsupported('EXDEV'))).rejects.toMatchObject({
    code: 'EXDEV',
  })
  expect(await readFile(at('a.md'), 'utf8')).toBe('a')
  expect(await readdir(at('sub'))).toEqual([])
})
