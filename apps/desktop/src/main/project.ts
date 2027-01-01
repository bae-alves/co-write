import { randomUUID } from 'node:crypto'
import {
  chmod,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  fileKind,
  isImage,
  isSameSort,
  isTextKind,
  MAX_ASSET_BYTES,
  MAX_FILE_BYTES,
  MAX_PDF_BYTES,
  namedAfter,
  type FileNode,
  type ProjectChange,
} from '@co-write/shared'
import { isWithin, resolveInsideRoot, toProjectPath } from './paths'
import { moveFile } from './move'
import { watchFolders } from './watch'

const SKIPPED_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'build'])
const MAX_ENTRIES = 5_000

const isSkipped = (name: string): boolean => name.startsWith('.') || SKIPPED_DIRS.has(name)

const isTextFile = (name: string): boolean => isTextKind(fileKind(name))

/**
 * Lists the documents and images below `root`, folders first, both alphabetical. Hidden entries, build
 * folders and symlinks are skipped; folders without any are left out.
 */
export async function listTree(root: string): Promise<FileNode[]> {
  let budget = MAX_ENTRIES
  const walk = async (dir: string): Promise<FileNode[]> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const dirs: FileNode[] = []
    const files: FileNode[] = []
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (budget-- <= 0) break
      if (isSkipped(entry.name)) continue
      const absolute = join(dir, entry.name)
      if (entry.isDirectory()) {
        const children = await walk(absolute)
        if (children.length > 0) {
          dirs.push({
            name: entry.name,
            path: toProjectPath(root, absolute),
            kind: 'dir',
            children,
          })
        }
      } else if (entry.isFile() && fileKind(entry.name)) {
        files.push({ name: entry.name, path: toProjectPath(root, absolute), kind: 'file' })
      }
    }
    return [...dirs, ...files]
  }
  return walk(root)
}

/** What `co-write <path>` asks for: a folder to open, and maybe a file in it to show. */
export interface LaunchTarget {
  readonly root: string
  readonly file: string | null
}

/**
 * The first argument naming an existing folder, document or image. Accepts paths (relative ones
 * resolve against `cwd`) and the `file://` URLs desktop launchers pass; switches are skipped.
 * Symlinks are resolved, so the file lands inside the folder that really contains it.
 */
export async function launchTarget(
  args: readonly string[],
  cwd: string,
): Promise<LaunchTarget | null> {
  for (const arg of args) {
    if (arg.startsWith('-')) continue
    let path: string
    try {
      path = await realpath(arg.startsWith('file://') ? fileURLToPath(arg) : resolve(cwd, arg))
    } catch {
      continue
    }
    const info = await stat(path)
    if (info.isDirectory()) return { root: path, file: null }
    if (info.isFile() && fileKind(path)) return { root: dirname(path), file: basename(path) }
  }
  return null
}

/** The paths of the text documents in `tree`, in its order. */
export const documentPaths = (tree: readonly FileNode[]): string[] =>
  tree.flatMap(({ kind, path, children = [] }) =>
    kind === 'dir' ? documentPaths(children) : isTextFile(path) ? [path] : [],
  )

/** Fails unless it is a regular file, and no larger than that: reading a pipe would never end. */
export async function checkFile(absolute: string, path: string, maxBytes: number): Promise<void> {
  const info = await stat(absolute).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'ENOENT' ? new Error(`There is no file ${path}`) : error
  })
  if (!info.isFile()) throw new Error(`Not a file: ${path}`)
  if (info.size > maxBytes) throw new Error(`File too large: ${path}`)
}

/** Only what can be written back as it was: other encodings would be replaced by `\ufffd`. */
export async function readProjectFile(root: string, path: string): Promise<string> {
  const absolute = await resolveInsideRoot(root, path)
  await checkFile(absolute, path, MAX_FILE_BYTES)
  const bytes = await readFile(absolute)
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error(`${path} is not UTF-8 text, so it can’t be edited without damage`)
  }
}

/** The bytes of an image or a PDF. */
export async function readProjectAsset(root: string, path: string): Promise<Uint8Array> {
  const absolute = await resolveInsideRoot(root, path)
  // Of the file itself: a link named .png may point at anything in the project.
  const kind = fileKind(absolute)
  if (!isImage(kind) && kind !== 'pdf') throw new Error(`Not an image or PDF: ${path}`)
  await checkFile(absolute, path, kind === 'pdf' ? MAX_PDF_BYTES : MAX_ASSET_BYTES)
  return readFile(absolute)
}

/** Writes a new image, and the folders it goes in. Never replaces a file. */
export async function writeProjectAsset(
  root: string,
  path: string,
  bytes: Uint8Array,
): Promise<void> {
  if (!isImage(fileKind(path))) throw new Error(`Not an image: ${path}`)
  await writeFile(await newFile(root, path), bytes, { flag: 'wx' })
}

/**
 * Writes via a temp file + rename so a crash never leaves a half-written document. With a `base`, only
 * over a file that still reads that; false if it does not, or if it is gone.
 */
export async function saveProjectFile(
  root: string,
  path: string,
  content: string,
  base: string | null = null,
): Promise<boolean> {
  if (!isTextFile(path)) throw new Error(`Not a document: ${path}`)
  const absolute = await resolveInsideRoot(root, path)
  if (base !== null && (await readFile(absolute, 'utf8').catch(() => null)) !== base) return false
  const temp = join(dirname(absolute), `.${basename(absolute)}.co-write-${randomUUID()}.tmp`)
  await writeFile(temp, content, { encoding: 'utf8', flag: 'wx' })
  // A script stays executable, a private file private.
  const old = await stat(absolute).catch(() => null)
  if (old) await chmod(temp, old.mode)
  await rename(temp, absolute)
  return true
}

/** A file picked in a dialog, as its path in the project; null if it is somewhere else. */
export async function pickedPath(root: string, absolute: string): Promise<string | null> {
  const realRoot = await realpath(root)
  const real = join(await realpath(dirname(absolute)), basename(absolute))
  return real !== realRoot && isWithin(realRoot, real) ? toProjectPath(realRoot, real) : null
}

/**
 * Writes the text of the document `from` to the file picked for it, and returns its path in the
 * project. A name that is no document's gets the extension of `from`. The dialog has asked about
 * replacing the file with the name it was given, so only that one is ever replaced.
 */
export async function saveProjectFileAs(
  root: string,
  from: string,
  picked: string,
  content: string,
): Promise<string> {
  const target = namedAfter(from, picked)
  const path = await pickedPath(root, target)
  if (path === null) throw new Error('Choose a place inside the open folder')
  if (target === picked) await saveProjectFile(root, path, content)
  else {
    await writeFile(await resolveInsideRoot(root, path), content, { flag: 'wx' }).catch(
      (error: NodeJS.ErrnoException) => {
        throw error.code === 'EEXIST' ? new Error(`${path} already exists`) : error
      },
    )
  }
  return path
}

/** Where to create `path`, once its folder exists. */
async function newFile(root: string, path: string): Promise<string> {
  const absolute = await resolveInsideRoot(root, path)
  await mkdir(dirname(absolute), { recursive: true })
  // Re-check: mkdir may have walked through a symlinked folder created in the meantime.
  return resolveInsideRoot(root, path)
}

export async function createProjectFile(root: string, path: string): Promise<void> {
  if (!isTextFile(path)) throw new Error(`Not a document: ${path}`)
  const handle = await open(await newFile(root, path), 'wx')
  await handle.close()
}

/** Where a listed document or image really is. Refuses links (never listed): it is about their target then. */
export async function listedFile(root: string, path: string): Promise<string> {
  if (!fileKind(path)) throw new Error(`Not a document or image: ${path}`)
  const absolute = await resolveInsideRoot(root, path)
  if (absolute !== join(await realpath(root), ...path.split('/'))) {
    throw new Error(`Not a file in the project: ${path}`)
  }
  const info = await stat(absolute).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'ENOENT' ? new Error(`There is no file ${path}`) : error
  })
  if (!info.isFile()) throw new Error(`Not a file: ${path}`)
  return absolute
}

/** Moves a document or image within the project. Never replaces a file. */
export async function renameProjectFile(root: string, from: string, to: string): Promise<void> {
  const absolute = await listedFile(root, from)
  if (!isSameSort(from, to)) {
    throw new Error(`${from} can’t become ${to}`)
  }
  await moveFile(absolute, await newFile(root, to)).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'EEXIST' ? new Error(`${to} already exists`) : error
  })
}

/** Moves a document or image to the system trash (`trash`: Electron's `shell.trashItem`). */
export async function trashProjectFile(
  root: string,
  path: string,
  trash: (absolute: string) => Promise<void>,
): Promise<void> {
  await trash(await listedFile(root, path))
}

/**
 * Watches the project and reports tree changes (debounced) and changes to individual documents
 * and images. Returns a function that stops watching.
 */
export function watchProject(
  root: string,
  onChange: (change: ProjectChange) => void,
  /** File mode: watch only this file. */
  only: string | null = null,
): () => void {
  let timer: NodeJS.Timeout | undefined
  const changedFiles = new Set<string>()
  const report = () => {
    for (const path of changedFiles) onChange({ kind: 'file', path })
    changedFiles.clear()
    if (only === null) void listTree(root).then((tree) => onChange({ kind: 'tree', tree }))
  }
  const stop = watchFolders(
    root,
    isSkipped,
    (path) => {
      if (only !== null && path !== only) return
      if (fileKind(path)) changedFiles.add(path)
      clearTimeout(timer)
      timer = setTimeout(report, 150)
    },
    { deep: only === null },
  )
  return () => {
    clearTimeout(timer)
    stop()
  }
}
