import { fileKind, isImage, type FileNode } from '@co-write/shared'
import { documentIntents } from '@/features/document/intent'
import { localPath, useDocument } from '@/features/document/model'
import { previewIntents } from '@/features/preview/intent'
import { projectIntents } from '@/features/project/intent'
import { useProject } from '@/features/project/model'
import { filePaths, hasFile } from '@/kit/file-tree'
import { relativePath, resolveLink } from '@/kit/links'
import { headingsOf, type Heading } from '@/kit/markdown'
import { linksRepository, type LinksRepository } from './repository'

export interface LinksDeps {
  readonly repository: LinksRepository
  /** The open local file; null for shared documents and when nothing is open. */
  readonly openPath: () => string | null
  readonly files: () => readonly FileNode[]
  readonly openFile: (path: string) => Promise<void>
  /** Remembers the place in the open document, to go back to. */
  readonly leavePlace: () => void
  readonly revealAnchor: (id: string) => void
}

/** Links in the open document: where they lead, and where they could. No state of its own. */
export function createLinkIntents(deps: LinksDeps) {
  return {
    /** The files a link or an image in the open document can name, and how. */
    targets(kind: 'link' | 'image'): string[] {
      const from = deps.openPath()
      if (from === null) return []
      return filePaths(deps.files())
        .filter((path) => path !== from && (kind === 'link' || isImage(fileKind(path))))
        .map((path) => relativePath(path, from))
    },

    /** The headings of the listed Markdown file that a link to `href` leads to. */
    async headingsIn(href: string): Promise<readonly Heading[]> {
      const target = resolveLink(href, deps.openPath())
      if (target?.kind !== 'file' || fileKind(target.path) !== 'markdown') return []
      if (!hasFile(deps.files(), target.path)) return []
      return deps.repository.readFile(target.path).then(headingsOf, () => [])
    },

    /** Anchors, files listed in the project, and web or mail addresses; ignores the rest. */
    async follow(href: string): Promise<void> {
      const target = resolveLink(href, deps.openPath())
      switch (target?.kind) {
        case 'anchor':
          deps.leavePlace()
          return deps.revealAnchor(target.id)
        case 'file':
          if (!hasFile(deps.files(), target.path)) return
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
  openPath: () => localPath(useDocument.getState().state),
  files: () => {
    const state = useProject.getState().state
    return state.tag === 'open' ? state.tree : []
  },
  openFile: (path) => projectIntents.openFile(path),
  leavePlace: () => documentIntents.leavePlace(),
  revealAnchor: (id) => previewIntents.revealAnchor(id),
})
