import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import type { FileNode } from '@co-write/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { launchTarget, watchProject } from './project'

let base: string

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'co-write-launch-')))
  await mkdir(join(base, 'notes'))
  await writeFile(join(base, 'notes', 'a.md'), '# a')
  await writeFile(join(base, 'notes', 'b.zip'), 'b')
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('launchTarget', () => {
  it('opens a Markdown file inside its folder', async () => {
    expect(await launchTarget([join(base, 'notes', 'a.md')], '/')).toEqual({
      root: join(base, 'notes'),
      file: 'a.md',
    })
  })

  it('opens folders, relative paths and file:// URLs', async () => {
    expect(await launchTarget(['notes'], base)).toEqual({ root: join(base, 'notes'), file: null })
    expect(await launchTarget([pathToFileURL(join(base, 'notes', 'a.md')).href], '/')).toEqual({
      root: join(base, 'notes'),
      file: 'a.md',
    })
  })

  it('opens images too', async () => {
    await writeFile(join(base, 'notes', 'c.png'), 'x')
    expect(await launchTarget([join(base, 'notes', 'c.png')], '/')).toEqual({
      root: join(base, 'notes'),
      file: 'c.png',
    })
    expect(await launchTarget([join(base, 'notes', 'b.zip')], '/')).toBeNull()
    await writeFile(join(base, 'notes', 'Makefile'), 'all:')
    expect(await launchTarget([join(base, 'notes', 'Makefile')], '/')).toMatchObject({
      file: 'Makefile',
    })
  })

  it('follows symlinks to the folder that really holds the file', async () => {
    await symlink(join(base, 'notes', 'a.md'), join(base, 'link.md'))
    expect(await launchTarget([join(base, 'link.md')], '/')).toEqual({
      root: join(base, 'notes'),
      file: 'a.md',
    })
  })

  it('skips switches, missing paths and non-Markdown files', async () => {
    const args = ['--no-sandbox', join(base, 'missing.md'), join(base, 'notes', 'b.zip')]
    expect(await launchTarget(args, base)).toBeNull()
    expect(await launchTarget([], base)).toBeNull()
  })
})

describe('watchProject', () => {
  let stop = () => {}
  let changed: string[] = []
  let tree: readonly FileNode[] = []
  const start = async (only: string | null = null) => {
    changed = []
    tree = []
    stop = watchProject(
      base,
      (change) => {
        if (change.kind === 'file') changed.push(change.path)
        else tree = change.tree
      },
      only,
    )
    await sleep(100) // until the folders are watched
  }
  const write = (path: string) => writeFile(join(base, path), 'x')
  /** What saving does, here and in most editors: the file is a new one every time. */
  const replace = async (path: string) => {
    await write('notes/.temp')
    await rename(join(base, 'notes/.temp'), join(base, path))
  }
  const reported = async (...paths: string[]) => {
    await vi.waitFor(() => expect([...new Set(changed)].sort()).toEqual(paths), 3000)
    changed = []
  }

  afterEach(() => stop())

  it('reports documents and images, not other or hidden files', async () => {
    await start()
    for (const path of ['a.md', 'c.svg', 'notes/b.png', 'd.zip', '.hidden.png']) await write(path)
    await reported('a.md', 'c.svg', 'notes/b.png')
  })

  it('keeps reporting a file that is replaced again and again', async () => {
    await start()
    for (let i = 0; i < 3; i++) {
      await replace('notes/a.md')
      await reported('notes/a.md')
    }
    await rm(join(base, 'notes/a.md'))
    await reported('notes/a.md')
    await write('notes/a.md')
    await reported('notes/a.md')
  })

  it('follows new folders, with what is already in them', async () => {
    await start()
    await mkdir(join(base, 'new/deep'), { recursive: true })
    await write('new/deep/early.md')
    await reported('new/deep/early.md')
    await write('new/deep/late.md')
    await reported('new/deep/late.md')
    expect(tree.map((node) => node.name)).toEqual(['new', 'notes'])
  })

  it('follows a folder that is moved, and one that takes its place', async () => {
    await start()
    await rename(join(base, 'notes'), join(base, 'moved'))
    await reported('moved/a.md')
    await mkdir(join(base, 'notes'))
    await vi.waitFor(() => expect(tree.map((node) => node.name)).toEqual(['moved']))
    await write('notes/n.md')
    await write('moved/m.md')
    await reported('moved/m.md', 'notes/n.md')
  })

  it('stays out of hidden and build folders, and does not follow links', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'co-write-outside-'))
    await symlink(outside, join(base, 'link'))
    for (const folder of ['node_modules/x', '.git'])
      await mkdir(join(base, folder), { recursive: true })
    await start()
    for (const path of ['node_modules/x/r.md', '.git/d.md', 'link/o.md', 'a.md']) await write(path)
    await reported('a.md')
    await rm(outside, { recursive: true })
  })

  it('reports only the open file when no folder is open', async () => {
    await start('b.md')
    for (const path of ['a.md', 'notes/b.md', 'b.md']) await write(path)
    await reported('b.md')
    expect(tree).toEqual([])
  })

  it('is silent once stopped, also right after starting', async () => {
    await start()
    await write('a.md')
    stop()
    const again = watchProject(base, () => changed.push('late'))
    again()
    await write('b.md')
    await sleep(300)
    expect(changed).toEqual([])
  })
})
