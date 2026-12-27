import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { launchTarget, watchProject } from './project'

let base: string

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'co-write-launch-')))
  await mkdir(join(base, 'notes'))
  await writeFile(join(base, 'notes', 'a.md'), '# a')
  await writeFile(join(base, 'notes', 'b.txt'), 'b')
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

  it('follows symlinks to the folder that really holds the file', async () => {
    await symlink(join(base, 'notes', 'a.md'), join(base, 'link.md'))
    expect(await launchTarget([join(base, 'link.md')], '/')).toEqual({
      root: join(base, 'notes'),
      file: 'a.md',
    })
  })

  it('skips switches, missing paths and non-Markdown files', async () => {
    const args = ['--no-sandbox', join(base, 'missing.md'), join(base, 'notes', 'b.txt')]
    expect(await launchTarget(args, base)).toBeNull()
    expect(await launchTarget([], base)).toBeNull()
  })
})

describe('watchProject', () => {
  it('reports changes to documents and images, not to other or hidden files', async () => {
    await mkdir(join(base, 'img'))
    const changed = new Set<string>()
    const stop = watchProject(base, (change) => {
      if (change.kind === 'file') changed.add(change.path)
    })
    try {
      for (const path of ['a.md', 'img/b.png', 'c.svg', 'd.txt', '.hidden.png']) {
        await writeFile(join(base, path), 'x')
      }
      await vi.waitFor(
        () => expect([...changed].sort()).toEqual(['a.md', 'c.svg', 'img/b.png']),
        3000,
      )
    } finally {
      stop()
    }
  })
})
