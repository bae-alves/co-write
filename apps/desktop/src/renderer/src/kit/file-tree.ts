import type { FileNode } from '@co-write/shared'

/** Whether the project lists a file (not a folder) at `path`. */
export const hasFile = (tree: readonly FileNode[], path: string): boolean =>
  tree.some((node) =>
    node.kind === 'file' ? node.path === path : hasFile(node.children ?? [], path),
  )
