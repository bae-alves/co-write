import type {
  FileMenuChoice,
  OpenedFile,
  ProjectChange,
  ProjectInfo,
  RecentFolder,
} from '@co-write/shared'
import { z } from 'zod'
import { desktopApi } from '@/server/repository'

const OpenFilesSchema = z.object({
  /** In the order of their tabs. */
  paths: z.array(z.string()).readonly(),
  /** The one that is shown, or was last. */
  shown: z.string().nullable(),
})
export type OpenFiles = Readonly<z.infer<typeof OpenFilesSchema>>

export interface ProjectRepository {
  /** Asks the user for a folder; null when they cancel. */
  pickAndOpen(): Promise<ProjectInfo | null>
  /** Asks the user for a file; null when they cancel. */
  pickFile(): Promise<OpenedFile | null>
  /** The folders opened last, the latest first. */
  recent(): Promise<readonly RecentFolder[]>
  openRecent(id: string): Promise<ProjectInfo>
  /** A recent folder was chosen in the menu bar. */
  onRecentChosen(listener: (id: string) => void): () => void
  /** The folder this window already has open (e.g. after a renderer reload). */
  current(): Promise<ProjectInfo | null>
  /** File mode → folder mode. */
  openFileFolder(): Promise<ProjectInfo | null>
  createFile(path: string): Promise<void>
  /** Fails if `to` exists. */
  renameFile(from: string, to: string): Promise<void>
  /** Moves the file to the system trash. */
  trashFile(path: string): Promise<void>
  /** Shows the native menu of a file; null if it is dismissed or main did what was chosen. */
  showFileMenu(path: string): Promise<FileMenuChoice | null>
  onChange(listener: (change: ProjectChange) => void): () => void
  /** What to open again if this window reloads. */
  rememberFiles(files: OpenFiles): void
  rememberedFiles(): OpenFiles | null
}

/** In sessionStorage: it belongs to this window and is gone once that closes. */
const OPEN_FILES_KEY = 'co-write.open-files'

const noop = () => {}

export function createProjectRepository(): ProjectRepository {
  const api = () => {
    const value = desktopApi()
    if (!value) throw new Error('Opening folders needs the desktop app')
    return value
  }
  return {
    pickAndOpen: () => api().openProject(),
    pickFile: () => api().openFile(),
    recent: async () => (await desktopApi()?.recentFolders()) ?? [],
    openRecent: (id) => api().openRecent(id),
    onRecentChosen: (listener) => desktopApi()?.onRecentChosen(listener) ?? noop,
    current: async () => (await desktopApi()?.listProject()) ?? null,
    openFileFolder: () => api().openFileFolder(),
    createFile: (path) => api().createFile(path),
    renameFile: (from, to) => api().renameFile(from, to),
    trashFile: (path) => api().trashFile(path),
    showFileMenu: (path) => api().showFileMenu(path),
    onChange: (listener) => desktopApi()?.onProjectChanged(listener) ?? noop,
    rememberFiles: (files) => sessionStorage.setItem(OPEN_FILES_KEY, JSON.stringify(files)),
    rememberedFiles() {
      try {
        return OpenFilesSchema.parse(JSON.parse(sessionStorage.getItem(OPEN_FILES_KEY) ?? 'null'))
      } catch {
        return null
      }
    },
  }
}

export const projectRepository = createProjectRepository()
