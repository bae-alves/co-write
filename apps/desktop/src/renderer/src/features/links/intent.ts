import type { FileNode } from '@co-write/shared'
import { useDocument } from '@/features/document/model'
import { previewIntents } from '@/features/preview/intent'
import { projectIntents } from '@/features/project/intent'
import { useProject } from '@/features/project/model'
import { resolveLink } from '@/kit/links'
import { linksRepository, type LinksRepository } from './repository'

export interface LinksDeps {
  readonly repository: LinksRepository
  /** The open local file; null for shared documents and when nothing is open. */
  readonly openPath: () => string | null
  readonly files: () => readonly FileNode[]
  readonly openFile: (path: string) => Promise<void>
  readonly revealAnchor: (id: string) => void
}

const lists = (nodes: readonly FileNode[], path: string): boolean =>
  nodes.some((node) =>
    node.kind === 'file' ? node.path === path : lists(node.children ?? [], path),
  )

/** Follows links in the open document, from the preview or the source. No state of its own. */
export function createLinkIntents(deps: LinksDeps) {
  return {
    /** Anchors, files listed in the project, and web or mail addresses; ignores the rest. */
    async follow(href: string): Promise<void> {
      const target = resolveLink(href, deps.openPath())
      switch (target?.kind) {
        case 'anchor':
          return deps.revealAnchor(target.id)
        case 'file':
          if (!lists(deps.files(), target.path)) return
          await deps.openFile(target.path)
          if (target.id) deps.revealAnchor(target.id)
          return
        case 'external':
          return deps.repository.openExternal(target.url).catch(() => {})
      }
    },
  }
}

export const linkIntents = createLinkIntents({
  repository: linksRepository,
  openPath: () => {
    const state = useDocument.getState().state
    return 'ref' in state && state.ref.kind === 'local' ? state.ref.path : null
  },
  files: () => {
    const state = useProject.getState().state
    return state.tag === 'open' ? state.tree : []
  },
  openFile: (path) => projectIntents.openFile(path),
  revealAnchor: (id) => previewIntents.revealAnchor(id),
})
