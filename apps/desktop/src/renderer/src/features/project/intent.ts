import {
  columnsOf,
  fileKind,
  namedAfter,
  type FileNode,
  type ProjectChange,
  type ProjectInfo,
} from '@co-write/shared'
import { assetIntents } from '@/features/assets/intent'
import { documentIntents } from '@/features/document/intent'
import { localPath, useDocument } from '@/features/document/model'
import { pdfIntents } from '@/features/pdf/intent'
import { workbenchIntents } from '@/features/workbench/intent'
import type { Place } from '@/kit/editor-handle'
import { message, remoteMessage } from '@/kit/errors'
import { hasFile } from '@/kit/file-tree'
import { useProject, type Project } from './model'
import { projectRepository, type ProjectRepository } from './repository'

export interface ProjectDeps {
  readonly model: typeof useProject
  readonly repository: ProjectRepository
  readonly documents: {
    openLocal(path: string, at?: Place): Promise<void>
    fileChangedOnDisk(path: string): Promise<void>
    close(): Promise<void>
    /** Closes the open document and forgets the files of the project. */
    leaveProject(): Promise<void>
    /** A file has another path now. */
    renamed(from: string, to: string): void
    /** Closes the open file while it is moved, and goes on with it at `to`. */
    whileMoving(to: string, move: () => Promise<void>): Promise<void>
    /** Writes the draft of the open document now. */
    flush(): Promise<void>
    saveAs(moved: (project: ProjectInfo) => void): Promise<void>
  }
  readonly assets: { changed(path: string): void; clear(): void }
  readonly pdf: { changed(path: string): void }
  /** The local file open in the editor, if any. */
  readonly openPath: () => string | null
  readonly revealSource: () => void
  /** File mode starts with the files column hidden, without changing the remembered layout. */
  readonly hideFiles: () => void
  /** Asks for a new name for a file, to call `renameFile` with. */
  readonly askForName: (path: string) => void
}

/** `tree` without the file at `path`, and without folders that only held it (as main lists them). */
function withoutFile(tree: readonly FileNode[], path: string): FileNode[] {
  return tree.flatMap((node) => {
    if (node.kind === 'file') return node.path === path ? [] : [node]
    const children = withoutFile(node.children ?? [], path)
    return children.length > 0 ? [{ ...node, children }] : []
  })
}

/** `name` → a safe relative path for a file made of `original`: no leading slashes, no `..`. */
export function normalizeFileName(name: string, original = 'new.md'): string | null {
  const parts = name
    .trim()
    .split(/[\\/]+/)
    .filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.some((part) => part === '..')) return null
  return namedAfter(original, parts.join('/'))
}

export function createProjectIntents({
  model,
  repository,
  documents,
  assets,
  pdf,
  openPath,
  revealSource,
  hideFiles,
  askForName,
}: ProjectDeps) {
  const go = (next: Project) => model.getState().go(next)
  const show = (info: ProjectInfo, now = model.getState().state) => {
    go({
      tag: 'open',
      name: info.name,
      tree: info.tree,
      file: info.file ?? null,
      collapsed: now.tag === 'open' && now.name === info.name ? now.collapsed : [],
      error: null,
    })
  }

  /** Asks for something else to open. Without an answer, everything stays as it was. */
  async function pick<T>(
    ask: () => Promise<T | null>,
  ): Promise<{ picked: T; before: Project } | null> {
    const before = model.getState().state
    if (before.tag === 'opening') return null
    go({ tag: 'opening' })
    try {
      // Main files drafts under the project that is open, which is about to be another one.
      await documents.flush()
      const picked = await ask()
      if (picked !== null) return { picked, before }
      go({ ...before })
    } catch (error) {
      go({ ...before, error: message(error) })
    }
    return null
  }

  async function replaceFolder(ask: () => Promise<ProjectInfo | null>): Promise<void> {
    const answer = await pick(ask)
    if (!answer) return
    await documents.leaveProject()
    assets.clear()
    show(answer.picked)
  }

  return {
    /** Re-attaches to the folder main already has open (after a reload, or `co-write <path>`). */
    async restore(): Promise<void> {
      const info = await repository.current().catch(() => null)
      const recent = info ? [] : await repository.recent().catch(() => [])
      if (model.getState().state.tag !== 'none') return
      if (!info) return go({ tag: 'none', error: null, recent })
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

    openFolder: () => replaceFolder(() => repository.pickAndOpen()),

    /** Opens a folder of those listed as `recent`. */
    openRecent: (id: string) => replaceFolder(() => repository.openRecent(id)),

    /** Opens a file the user picks: in the folder that is open if it is in it, or else on its own. */
    async pickFile(): Promise<void> {
      const answer = await pick(() => repository.pickFile())
      if (!answer) return
      const { project, path } = answer.picked
      if (project.file) {
        await documents.leaveProject()
        assets.clear()
      }
      show(project, answer.before)
      await this.openFile(path)
    },

    /** Saves the open file under a name the user picks, and goes on with that one. */
    async saveFileAs(): Promise<void> {
      await documents.saveAs((project) => {
        if (project.file) assets.clear() // their paths start from another folder now
        show(project)
      })
    },

    applyChange(change: ProjectChange): void {
      const now = model.getState().state
      if (now.tag !== 'open') return
      if (change.kind === 'tree') go({ ...now, tree: change.tree, error: null })
      else {
        assets.changed(change.path)
        pdf.changed(change.path)
        void documents.fileChangedOnDisk(change.path)
      }
    },

    toggleFolder(path: string): void {
      const now = model.getState().state
      if (now.tag !== 'open') return
      const collapsed = now.collapsed.includes(path)
        ? now.collapsed.filter((p) => p !== path)
        : [...now.collapsed, path]
      go({ ...now, collapsed })
    },

    /** Opens a listed file, with the cursor at `at`. */
    async openFile(path: string, at?: Place): Promise<void> {
      const { source, preview } = columnsOf(fileKind(path))
      if (source && preview) revealSource()
      await documents.openLocal(path, at)
    },

    /** Creates `name` in the project and opens it. Returns an error message, or null. */
    async createFile(name: string): Promise<string | null> {
      const now = model.getState().state
      if (now.tag !== 'open' || now.file !== null) return 'Open a folder first.'
      const path = normalizeFileName(name)
      if (!path) return 'Enter a file name inside the project.'
      try {
        await repository.createFile(path)
      } catch (error) {
        return remoteMessage(error)
      }
      await this.openFile(path)
      return null
    },

    async showFileMenu(path: string): Promise<void> {
      switch (await repository.showFileMenu(path).catch(() => null)) {
        case 'open':
          return this.openFile(path)
        case 'rename':
          return askForName(path)
        case 'trash':
          return this.trashFile(path)
      }
    },

    /** Renames or moves `path` within the project. Returns an error message, or null. */
    async renameFile(path: string, name: string): Promise<string | null> {
      const now = model.getState().state
      if (now.tag !== 'open' || now.file !== null) return 'Open a folder first.'
      const to = normalizeFileName(name, path)
      if (!to) return 'Enter a file name inside the project.'
      if (to === path) return null
      const move = async () => {
        await repository.renameFile(path, to)
        documents.renamed(path, to)
      }
      try {
        await (openPath() === path ? documents.whileMoving(to, move) : move())
      } catch (error) {
        return remoteMessage(error)
      }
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

    /** Wires main-process events (file system changes, the menu) into intents. Returns a stop function. */
    listen(): () => void {
      const stops = [
        repository.onChange((change) => this.applyChange(change)),
        repository.onRecentChosen((id) => void this.openRecent(id)),
      ]
      return () => stops.forEach((stop) => stop())
    },
  }
}

export const projectIntents = createProjectIntents({
  model: useProject,
  repository: projectRepository,
  documents: documentIntents,
  assets: assetIntents,
  pdf: pdfIntents,
  openPath: () => localPath(useDocument.getState().state),
  revealSource: () => workbenchIntents.reveal('source'),
  hideFiles: () => workbenchIntents.setVisible('files', false, { remember: false }),
  askForName: (path) => workbenchIntents.openDialog('rename', path),
})
