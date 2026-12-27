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
    repository: { openExternal: vi.fn(async () => {}) },
    openPath: () => openPath,
    files: () => files,
    openFile: vi.fn(async (path: string) => void calls.push(`open ${path}`)),
    revealAnchor: vi.fn((id: string) => void calls.push(`reveal ${id}`)),
  }
  return { intents: createLinkIntents(deps), ...deps, calls }
}

describe('link intents', () => {
  it('jumps to an anchor in the open document', async () => {
    const { intents, calls } = setup()
    await intents.follow('#setup')
    expect(calls).toEqual(['reveal setup'])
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

  it('survives the system refusing to open an address', async () => {
    const { intents, repository } = setup()
    repository.openExternal.mockRejectedValueOnce(new Error('no browser'))
    await expect(intents.follow('https://example.org/')).resolves.toBeUndefined()
  })
})
