import { watch, type FSWatcher } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const MAX_FOLDERS = 5_000

/**
 * Reports the path (relative to `root`, `/`-separated) of everything created, written, moved or
 * deleted in `root` and the folders below it, except what `skip` names. Links are not followed.
 * Returns a function that stops watching.
 *
 * One watch per folder instead of `fs.watch`'s `recursive`: in Electron's Node that one goes
 * blind to a file for good once it was replaced by a rename, which is how most programs save.
 */
export function watchFolders(
  root: string,
  skip: (name: string) => boolean,
  onChange: (path: string) => void,
  { deep = true } = {},
): () => void {
  const watchers = new Map<string, FSWatcher>()
  let stopped = false

  const drop = (folder: string) => {
    for (const [path, watcher] of watchers) {
      if (path !== folder && !path.startsWith(`${folder}/`)) continue
      watcher.close()
      watchers.delete(path)
    }
  }

  /** Watches `folder` and those in it; `found` hears of the files that are already there. */
  const add = async (folder: string, found?: (path: string) => void): Promise<void> => {
    if (stopped || watchers.size >= MAX_FOLDERS) return
    const within = (name: string) => (folder === '' ? name : `${folder}/${name}`)
    watchers.get(folder)?.close()
    try {
      const watcher = watch(join(root, folder), (event, name) => {
        if (name === null || skip(name)) return
        onChange(within(name))
        // Created, moved or deleted: if it is a folder, the watches below it are out of date.
        if (deep && event === 'rename') void renew(within(name))
      })
      watcher.on('error', () => watcher.close())
      watchers.set(folder, watcher)
    } catch {
      return // Best effort: gone again, not readable, or too many watches for the system.
    }
    if (!deep) return
    // Only now, so that nothing created in the meantime is missed.
    const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (skip(entry.name)) continue
      if (entry.isDirectory()) await add(within(entry.name), found)
      else found?.(within(entry.name))
    }
  }

  const renew = async (path: string) => {
    drop(path)
    const info = await lstat(join(root, path)).catch(() => null)
    if (info?.isDirectory()) await add(path, onChange)
  }

  void add('')
  return () => {
    stopped = true
    for (const watcher of watchers.values()) watcher.close()
    watchers.clear()
  }
}
