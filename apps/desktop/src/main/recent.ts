import { createHash } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { RecentFolder } from '@co-write/shared'
import { loadRecentFolders, storeRecentFolders } from './storage'

const MAX_RECENT = 10

/** The page asks for a folder by this: it never gets to name a path. */
export const idOf = (path: string): string =>
  createHash('sha256').update(path).digest('hex').slice(0, 16)

const isFolder = (path: string): Promise<boolean> =>
  stat(path).then(
    (info) => info.isDirectory(),
    () => false,
  )

export interface RecentFolders {
  /** The last opened first. Those that are gone are left out, but come back with their drive. */
  list(): Promise<RecentFolder[]>
  add(root: string): Promise<void>
  /** The path of a listed folder that is still there. */
  find(id: string): Promise<string | null>
}

/** The folders opened last, kept in `file`. `changed` is called when `list` has others to tell. */
export async function openRecent(
  file: string,
  { home, changed }: { home: string; changed: () => void },
): Promise<RecentFolders> {
  let folders = await loadRecentFolders(file)
  let adding: Promise<void> = Promise.resolve()

  const existing = async (): Promise<string[]> => {
    const all = folders // another one may be added while the disk answers
    const there = await Promise.all(all.map(isFolder))
    return all.filter((_, index) => there[index])
  }

  const addNow = async (root: string): Promise<void> => {
    const path = await realpath(root).catch(() => null)
    if (path === null || folders[0] === path) return
    folders = [path, ...folders.filter((other) => other !== path)].slice(0, MAX_RECENT)
    changed()
    await storeRecentFolders(file, folders).catch(() => {}) // only a convenience
  }

  return {
    list: async () =>
      (await existing()).map((path) => ({
        id: idOf(path),
        name: basename(path) || path,
        path: path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path,
      })),
    add: (root) => (adding = adding.then(() => addNow(root))),
    find: async (id) => (await existing()).find((path) => idOf(path) === id) ?? null,
  }
}
