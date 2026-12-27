import type {
  FileMenuChoice,
  OpenedFile,
  ProjectChange,
  ProjectInfo,
  RecentFolder,
} from '@co-write/shared'
import { desktopApi } from '@/server/repository'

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
  /** The file to open again if this window reloads. */
  rememberFile(path: string | null): void
  rememberedFile(): string | null
}

/** In sessionStorage: it belongs to this window and is gone once that closes. */
const OPEN_FILE_KEY = 'co-write.open-file'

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
    rememberFile(path) {
      if (path === null) sessionStorage.removeItem(OPEN_FILE_KEY)
      else sessionStorage.setItem(OPEN_FILE_KEY, path)
    },
    rememberedFile: () => sessionStorage.getItem(OPEN_FILE_KEY),
  }
}

export const projectRepository = createProjectRepository()
