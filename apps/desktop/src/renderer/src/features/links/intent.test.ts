import type { FileNode } from '@co-write/shared'
import { describe, expect, it, vi } from 'vitest'
import { createLinkIntents } from './intent'

const tree: FileNode[] = [
  {
    name: 'docs',
    path: 'docs',
    kind: 'dir',
    children: [
      { name: 'a.md', path: 'docs/a.md', kind: 'file' },
      { name: 'b.md', path: 'docs/b.md', kind: 'file' },
    ],
  },
]

function setup({ openPath = 'docs/a.md' as string | null, files = tree } = {}) {
  const calls: string[] = []
  const deps = {
    repository: {
      openExternal: vi.fn(async () => {}),
      readFile: vi.fn(async (path: string) => `# In ${path}`),
    },
    openPath: () => openPath,
    files: () => files,
    openFile: vi.fn(async (path: string) => void calls.push(`open ${path}`)),
    leavePlace: vi.fn(() => void calls.push('leave')),
    revealAnchor: vi.fn((id: string) => void calls.push(`reveal ${id}`)),
  }
  return { intents: createLinkIntents(deps), ...deps, calls }
}

describe('link intents', () => {
  it('jumps to an anchor in the open document', async () => {
    const { intents, calls } = setup()
    await intents.follow('#setup')
    expect(calls).toEqual(['leave', 'reveal setup'])
  })

  it('opens a listed file, then jumps to its anchor', async () => {
    const { intents, calls } = setup()
    await intents.follow('b.md#setup')
    expect(calls).toEqual(['open docs/b.md', 'reveal setup'])
  })

  it('opens a file without jumping when the link has no anchor', async () => {
    const { intents, calls } = setup()
    await intents.follow('b.md')
    expect(calls).toEqual(['open docs/b.md'])
  })

  it('ignores files that are not in the folder', async () => {
    const { intents, calls, repository } = setup()
    await intents.follow('missing.md')
    await intents.follow('../docs')
    await intents.follow('../../etc/passwd')
    expect(calls).toEqual([])
    expect(repository.openExternal).not.toHaveBeenCalled()
  })

  it('hands web and mail addresses to the system', async () => {
    const { intents, repository, calls } = setup({ openPath: null })
    await intents.follow('https://example.org/')
    expect(repository.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.org/')
    expect(calls).toEqual([])
  })

  it('never passes other schemes on', async () => {
    const { intents, repository } = setup()
    await intents.follow('file:///etc/passwd')
    await intents.follow('javascript:alert(1)')
    expect(repository.openExternal).not.toHaveBeenCalled()
  })

  describe('what a link could lead to', () => {
    const files: FileNode[] = [
      ...tree,
      {
        name: 'img',
        path: 'img',
        kind: 'dir',
        children: [{ name: 'c.png', path: 'img/c.png', kind: 'file' }],
      },
      { name: 'd.svg', path: 'd.svg', kind: 'file' },
    ]

    it('is every other file, from where the open one is', () => {
      const { intents } = setup({ files })
      expect(intents.targets('link')).toEqual(['b.md', '../img/c.png', '../d.svg'])
    })

    it('is an image, for an image', () => {
      expect(setup({ files }).intents.targets('image')).toEqual(['../img/c.png', '../d.svg'])
    })

    it('is no file for a shared document, which has none around it', () => {
      expect(setup({ files, openPath: null }).intents.targets('link')).toEqual([])
    })

    it('is a heading in another document', async () => {
      const { intents, repository } = setup()
      expect(await intents.headingsIn('b.md')).toEqual([
        { id: 'in-docsbmd', text: 'In docs/b.md', level: 1, line: 1 },
      ])
      expect(repository.readFile).toHaveBeenCalledExactlyOnceWith('docs/b.md')
    })

    it.each(['missing.md', '../img/c.png', '../../etc/passwd', 'https://a.b/c.md', ''])(
      'is no heading in %j',
      async (path) => {
        const { intents, repository } = setup({ files })
        expect(await intents.headingsIn(path)).toEqual([])
        expect(repository.readFile).not.toHaveBeenCalled()
      },
    )

    it('is no heading in a file that can’t be read', async () => {
      const { intents, repository } = setup()
      repository.readFile.mockRejectedValueOnce(new Error('gone'))
      expect(await intents.headingsIn('b.md')).toEqual([])
    })
  })

  it('survives the system refusing to open an address', async () => {
    const { intents, repository } = setup()
    repository.openExternal.mockRejectedValueOnce(new Error('no browser'))
    await expect(intents.follow('https://example.org/')).resolves.toBeUndefined()
  })
})
