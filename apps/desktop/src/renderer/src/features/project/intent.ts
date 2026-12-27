import type { FileNode, ProjectChange, ProjectInfo } from '@co-write/shared'
import { documentIntents } from '@/features/document/intent'
import { useDocument } from '@/features/document/model'
import { workbenchIntents } from '@/features/workbench/intent'
import { hasFile } from '@/kit/file-tree'
import { useProject, type Project } from './model'
import { projectRepository, type ProjectRepository } from './repository'

export interface ProjectDeps {
  readonly model: typeof useProject
  readonly repository: ProjectRepository
  readonly documents: {
    openLocal(path: string): Promise<void>
    fileChangedOnDisk(path: string): Promise<void>
    close(): Promise<void>
  }
  /** The local file open in the editor, if any. */
  readonly openPath: () => string | null
  readonly revealSource: () => void
  /** File mode starts with the files column hidden, without changing the remembered layout. */
  readonly hideFiles: () => void
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))
/** Main's error, without Electron's "Error invoking remote method …" wrapping. */
const remoteMessage = (error: unknown): string =>
  message(error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** `tree` without the file at `path`, and without folders that only held it (as main lists them). */
function withoutFile(tree: readonly FileNode[], path: string): FileNode[] {
  return tree.flatMap((node) => {
    if (node.kind === 'file') return node.path === path ? [] : [node]
    const children = withoutFile(node.children ?? [], path)
    return children.length > 0 ? [{ ...node, children }] : []
  })
}

/** `name` → a safe relative Markdown path: no leading slashes, no `..`, `.md` added if missing. */
export function normalizeNewFileName(name: string): string | null {
  const parts = name
    .trim()
    .split(/[\\/]+/)
    .filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.some((part) => part === '..')) return null
  const path = parts.join('/')
  return /\.(md|markdown|mdown|mkd)$/i.test(path) ? path : `${path}.md`
}

export function createProjectIntents({
  model,
  repository,
  documents,
  openPath,
  revealSource,
  hideFiles,
}: ProjectDeps) {
  const go = (next: Project) => model.getState().go(next)
  const show = (info: ProjectInfo) => {
    const now = model.getState().state
    go({
      tag: 'open',
      name: info.name,
      tree: info.tree,
      file: info.file ?? null,
      collapsed: now.tag === 'open' && now.name === info.name ? now.collapsed : [],
      error: null,
    })
  }

  return {
    /** Re-attaches to the folder main already has open (after a reload, or `co-write <path>`). */
    async restore(): Promise<void> {
      const info = await repository.current().catch(() => null)
      if (!info || model.getState().state.tag !== 'none') return
      go({ tag: 'opening' })
      show(info)
      if (info.file) {
        hideFiles()
        return this.openFile(info.file)
      }
      const file = repository.rememberedFile()
      if (file && hasFile(info.tree, file)) await documents.openLocal(file)
    },

    /** The window is about to reload or close: `restore` opens this file again after a reload. */
    rememberOpenFile(): void {
      repository.rememberFile(openPath())
    },

    /** File mode → folder mode: the folder around the open file, keeping the file open. */
    async openFileFolder(): Promise<void> {
      const now = model.getState().state
      if (now.tag !== 'open' || now.file === null) return
      const info = await repository.openFileFolder().catch(() => null)
      if (info) show(info)
    },

    async openFolder(): Promise<void> {
      const before = model.getState().state
      if (before.tag === 'opening') return
      go({ tag: 'opening' })
      try {
        const info = await repository.pickAndOpen()
        if (!info) {
          // Cancelled: go back to where we were.
          if (before.tag === 'open') return go({ ...before })
          return go({ tag: 'none', error: null })
        }
        await documents.close()
        show(info)
      } catch (error) {
        return go({ tag: 'none', error: message(error) })
      }
    },

    applyChange(change: ProjectChange): void {
      const now = model.getState().state
      if (now.tag !== 'open') return
      if (change.kind === 'tree') go({ ...now, tree: change.tree, error: null })
      else void documents.fileChangedOnDisk(change.path)
    },

    toggleFolder(path: string): void {
      const now = model.getState().state
      if (now.tag !== 'open') return
      const collapsed = now.collapsed.includes(path)
        ? now.collapsed.filter((p) => p !== path)
        : [...now.collapsed, path]
      go({ ...now, collapsed })
    },

    async openFile(path: string): Promise<void> {
      revealSource()
      await documents.openLocal(path)
    },

    /** Creates `name` in the project and opens it. Returns an error message, or null. */
    async createFile(name: string): Promise<string | null> {
      const now = model.getState().state
      if (now.tag !== 'open' || now.file !== null) return 'Open a folder first.'
      const path = normalizeNewFileName(name)
      if (!path) return 'Enter a file name inside the project.'
      try {
        await repository.createFile(path)
      } catch (error) {
        return remoteMessage(error)
      }
      await this.openFile(path)
      return null
    },

    /**
     * Moves `path` to the system trash at once, without asking: the trash is the undo. An open
     * file is closed first, so its unsaved edits are kept as a draft that comes back with it.
     */
    async trashFile(path: string): Promise<void> {
      const now = model.getState().state
      if (now.tag !== 'open' || now.file !== null) return
      const wasOpen = openPath() === path
      if (wasOpen) await documents.close()
      try {
        await repository.trashFile(path)
      } catch (error) {
        const after = model.getState().state
        if (after.tag === 'open') go({ ...after, error: remoteMessage(error) })
        if (wasOpen) await this.openFile(path)
        return
      }
      // Don't wait for the watcher (it may not be running at all).
      const after = model.getState().state
      if (after.tag === 'open') go({ ...after, tree: withoutFile(after.tree, path), error: null })
    },

    /** Wires main-process events (file system changes) into intents. Returns a stop function. */
    listen(): () => void {
      return repository.onChange((change) => this.applyChange(change))
    },
  }
}

export const projectIntents = createProjectIntents({
  model: useProject,
  repository: projectRepository,
  documents: documentIntents,
  openPath: () => {
    const state = useDocument.getState().state
    return 'ref' in state && state.ref.kind === 'local' ? state.ref.path : null
  },
  revealSource: () => workbenchIntents.reveal('source'),
  hideFiles: () => workbenchIntents.setVisible('files', false, { remember: false }),
})
