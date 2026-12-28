import type { FileNode } from '@co-write/shared'
import { describe, expect, it } from 'vitest'
import { hasFile } from './file-tree'

const tree: FileNode[] = [
  {
    name: 'docs',
    path: 'docs',
    kind: 'dir',
    children: [{ name: 'a.md', path: 'docs/a.md', kind: 'file' }],
  },
  { name: 'b.md', path: 'b.md', kind: 'file' },
]

describe('hasFile', () => {
  it('finds files at any depth, but not folders', () => {
    expect(hasFile(tree, 'b.md')).toBe(true)
    expect(hasFile(tree, 'docs/a.md')).toBe(true)
    expect(hasFile(tree, 'docs')).toBe(false)
    expect(hasFile(tree, 'a.md')).toBe(false)
    expect(hasFile([], 'b.md')).toBe(false)
  })
})
