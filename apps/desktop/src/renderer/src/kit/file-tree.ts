import type { FileNode } from '@co-write/shared'

/** The paths of all files, in the order they are listed. */
export const filePaths = (tree: readonly FileNode[]): string[] =>
  tree.flatMap((node) => (node.kind === 'file' ? [node.path] : filePaths(node.children ?? [])))

/** Whether the project lists a file (not a folder) at `path`. */
export const hasFile = (tree: readonly FileNode[], path: string): boolean =>
  tree.some((node) =>
    node.kind === 'file' ? node.path === path : hasFile(node.children ?? [], path),
  )
