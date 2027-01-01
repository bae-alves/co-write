import type { KeyObject } from 'node:crypto'
import { chmod, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, basename, join } from 'node:path'
import {
  AssetSchema,
  BackgroundSchema,
  CredentialsSchema,
  DocRefSchema,
  DocStateSchema,
  ExportFormatSchema,
  ExportPageSchema,
  ExportTitleSchema,
  ExternalUrlSchema,
  FileContentSchema,
  InstalledThemeIdSchema,
  IpcChannel,
  NonceSchema,
  ProviderIdSchema,
  RecentIdSchema,
  RelativePathSchema,
  ServerUrlSchema,
  SpellcheckLanguagesSchema,
  type DocRef,
  type ExportFormat,
  type FileMenuChoice,
  type OpenedFile,
  type ProjectChange,
  type ProjectInfo,
  type SpellcheckLanguage,
  OpenTextSchema,
  SearchQuerySchema,
} from '@co-write/shared'
import type {
  BrowserWindow,
  IpcMain,
  IpcMainInvokeEvent,
  MenuItemConstructorOptions,
  WebContents,
} from 'electron'
import type { Worker } from 'node:worker_threads'
import { z } from 'zod'
import { exportName, writeExport, type Paper } from './export'
import { fileMenuTemplate } from './file-menu'
import {
  exportPrivateKey,
  generateKey,
  keyInfo,
  loadKey,
  MAX_KEY_FILE_BYTES,
  parsePrivateKey,
  signLogin,
  storeKey,
} from './keys'
import { loopback, pkce } from './oauth'
import {
  createProjectFile,
  launchTarget,
  listedFile,
  listTree,
  pickedPath,
  readProjectAsset,
  readProjectFile,
  type LaunchTarget,
  renameProjectFile,
  saveProjectFile,
  saveProjectFileAs,
  trashProjectFile,
  watchProject,
  writeProjectAsset,
  documentPaths,
} from './project'
import type { RecentFolders } from './recent'
import { checkQuery, runSearch, type SearchJob } from './search'
import {
  credentialsFile,
  docStateFile,
  loadBytes,
  loadCredentials,
  moveBytes,
  removeFile,
  storeBytes,
  storeCredentials,
  type Cipher,
} from './storage'
import type { VsCodeThemes } from './vscode-themes'

export class UntrustedSenderError extends Error {
  constructor(url: string) {
    super(`IPC from an untrusted frame: ${url}`)
    this.name = 'UntrustedSenderError'
  }
}

/**
 * Only the app's own top-level page may call privileged APIs: the dev server in development,
 * `app://co-write` in production. Subframes are always refused.
 */
export function isTrustedSender(
  frameUrl: string | undefined,
  isMainFrame: boolean,
  appOrigin: string,
): boolean {
  if (!frameUrl || !isMainFrame) return false
  try {
    // Not `URL.origin`: Node reports "null" for custom schemes such as app://.
    const url = new URL(frameUrl)
    return `${url.protocol}//${url.host}` === appOrigin
  } catch {
    return false
  }
}

export interface IpcDeps {
  readonly ipcMain: Pick<IpcMain, 'handle'>
  readonly windowFor: (sender: WebContents) => BrowserWindow | null
  readonly pickFolder: (window: BrowserWindow | null) => Promise<string | null>
  /** Asks which document or image to open; null if cancelled. */
  readonly pickFile: (window: BrowserWindow | null) => Promise<string | null>
  /** Asks where to save a document, starting from `suggestion`, and before replacing a file. */
  readonly pickSaveTarget: (
    window: BrowserWindow | null,
    suggestion: string,
  ) => Promise<string | null>
  /** Asks where to put an exported page, starting from `suggestion`; null if cancelled. */
  readonly pickExportTarget: (
    window: BrowserWindow | null,
    format: Exclude<ExportFormat, 'print'>,
    suggestion: string,
  ) => Promise<string | null>
  readonly paper: Paper
  /** Asks where to read a key from, or where to write one; null if cancelled. */
  readonly pickKeyFile: (
    window: BrowserWindow | null,
    purpose: 'import' | 'export',
  ) => Promise<string | null>
  readonly recent: RecentFolders
  readonly themes: VsCodeThemes
  /** Origin of the renderer page: the dev server, or `app://co-write`. */
  readonly appOrigin: string
  readonly userDataDir: string
  readonly cipher: Cipher
  /** Opens a URL in the user's browser. */
  readonly openExternal: (url: string) => Promise<void>
  /** Shows a menu at the pointer. Settles when it is closed, after what was chosen has run. */
  readonly popUp: (
    window: BrowserWindow | null,
    template: MenuItemConstructorOptions[],
  ) => Promise<void>
  /** Shows a file in the system's file manager. */
  readonly revealFile: (absolute: string) => void
  readonly copyText: (text: string) => void
  /** Has a worker go through the files. */
  readonly startSearch: (job: SearchJob) => Pick<Worker, 'on' | 'terminate'>
  /** Moves a file to the system trash. */
  readonly trashItem: (absolute: string) => Promise<void>
  readonly setSpellcheckLanguages: (languages: readonly SpellcheckLanguage[]) => void
  readonly setFormatting: (sender: WebContents, on: boolean) => void
  /** Whether pages may load https images; changing it stores it and reloads every window. */
  readonly remoteImages: {
    current(): boolean
    change(allowed: boolean): Promise<void>
  }
  /** The server the app talks to; changing it stores it and reloads every window. */
  readonly server: {
    current(): string | null
    change(url: string | null): Promise<void>
  }
}

/** Per-window project state: the only folder that window's file calls may touch. */
interface ProjectSession {
  readonly root: string
  /** File mode: the one file in `root` this window may touch. Null in folder mode. */
  readonly file: string | null
  readonly stopWatching: () => void
}

const NoArgs = z.tuple([])

export function registerIpc(deps: IpcDeps): {
  /** `co-write <path>`: opens a folder (folder mode) or one file (file mode) before the renderer asks. */
  openLaunchTarget(sender: WebContents, target: LaunchTarget): void
  /** Settles once the files and document states being written are on disk; null when none are. */
  pendingWrites(): Promise<unknown> | null
} {
  const projects = new Map<number, ProjectSession>()
  const docStateDir = join(deps.userDataDir, 'doc-state')
  /** The current server's credentials file; null while no server is chosen. */
  const credentials = (): string | null => {
    const server = deps.server.current()
    return server ? credentialsFile(deps.userDataDir, server) : null
  }
  const writes = new Set<Promise<unknown>>()
  /** Lets quitting wait for `write`. */
  const finish = <Result>(write: Promise<Result>): Promise<Result> => {
    const done = () => void writes.delete(write)
    writes.add(write)
    write.then(done, done)
    return write
  }
  /** By window. */
  const searches = new Map<number, AbortController>()

  /** Registers a handler that checks the sender and parses its arguments before running. */
  const handle = <Schema extends z.ZodType<readonly unknown[]>, Result>(
    channel: string,
    schema: Schema,
    run: (event: IpcMainInvokeEvent, args: z.infer<Schema>) => Promise<Result>,
  ): void => {
    deps.ipcMain.handle(channel, async (event, ...raw: unknown[]) => {
      const frame = event.senderFrame
      const isMainFrame = frame !== null && frame === event.sender.mainFrame
      if (!isTrustedSender(frame?.url, isMainFrame, deps.appOrigin)) {
        throw new UntrustedSenderError(frame?.url ?? '<gone>')
      }
      return run(event, schema.parse(raw))
    })
  }

  const projectOf = (event: IpcMainInvokeEvent): ProjectSession => {
    const project = projects.get(event.sender.id)
    if (!project) throw new Error('No project is open')
    return project
  }

  /** The root `path` resolves against, once it is clear the window may touch `path` at all. */
  const rootFor = (event: IpcMainInvokeEvent, path: string): string => {
    const project = projectOf(event)
    if (project.file !== null && path !== project.file) {
      throw new Error(`Only ${project.file} is open; open its folder first`)
    }
    return project.root
  }

  const info = async ({
    root,
    file,
  }: Omit<ProjectSession, 'stopWatching'>): Promise<ProjectInfo> => ({
    name: root.split(/[\\/]/).filter(Boolean).pop() ?? root,
    ...(file === null
      ? { tree: await listTree(root) }
      : { tree: [{ name: file, path: file, kind: 'file' as const }], file }),
  })

  const attach = (sender: WebContents, root: string, file: string | null): void => {
    const id = sender.id
    const previous = projects.get(id)
    previous?.stopWatching()
    // Once per window, not per folder opened in it.
    if (!previous) {
      sender.once('destroyed', () => {
        projects.get(id)?.stopWatching()
        projects.delete(id)
      })
    }
    const stopWatching = watchProject(
      root,
      (change: ProjectChange) => {
        if (!sender.isDestroyed()) sender.send(IpcChannel.projectChanged, change)
      },
      file,
    )
    projects.set(id, { root, file, stopWatching })
    if (file === null) void deps.recent.add(root)
  }

  /** File mode: `absolute` becomes the only file the window may touch. */
  const openAlone = async (sender: WebContents, absolute: string): Promise<OpenedFile> => {
    const target = { root: dirname(absolute), file: basename(absolute) }
    attach(sender, target.root, target.file)
    return { project: await info(target), path: target.file }
  }

  handle(IpcChannel.openProject, NoArgs, async (event) => {
    const root = await deps.pickFolder(deps.windowFor(event.sender))
    if (!root) return null
    attach(event.sender, root, null)
    return info({ root, file: null })
  })

  handle(IpcChannel.recentFolders, NoArgs, async () => deps.recent.list())

  handle(IpcChannel.openRecent, z.tuple([RecentIdSchema]), async (event, [id]) => {
    const root = await deps.recent.find(id)
    if (!root) throw new Error('That folder is no longer there')
    attach(event.sender, root, null)
    return info({ root, file: null })
  })

  handle(IpcChannel.openFile, NoArgs, async (event) => {
    const picked = await deps.pickFile(deps.windowFor(event.sender))
    if (!picked) return null
    const target = await launchTarget([picked], '/')
    if (!target?.file) throw new Error(`co-write can’t open ${basename(picked)}`)
    const absolute = join(target.root, target.file)
    const project = projects.get(event.sender.id)
    if (project?.file === null) {
      const path = await pickedPath(project.root, absolute)
      if (path !== null) return { project: await info(project), path }
    }
    return openAlone(event.sender, absolute)
  })

  // Widens a window from its file to the folder holding it; the user asked for exactly that one.
  handle(IpcChannel.openFileFolder, NoArgs, async (event) => {
    const project = projects.get(event.sender.id)
    if (!project) return null
    if (project.file !== null) attach(event.sender, project.root, null)
    return info({ root: project.root, file: null })
  })

  handle(IpcChannel.listProject, NoArgs, async (event) => {
    const project = projects.get(event.sender.id)
    if (!project) return null
    return info(project)
  })

  handle(IpcChannel.readFile, z.tuple([RelativePathSchema]), async (event, [path]) =>
    readProjectFile(rootFor(event, path), path),
  )

  handle(
    IpcChannel.saveFile,
    z.tuple([RelativePathSchema, FileContentSchema, FileContentSchema.nullable()]),
    async (event, [path, content, base]) =>
      finish(saveProjectFile(rootFor(event, path), path, content, base)),
  )

  handle(
    IpcChannel.saveFileAs,
    z.tuple([RelativePathSchema, FileContentSchema]),
    async (event, [path, content]) => {
      const root = rootFor(event, path)
      const project = projectOf(event)
      const picked = await deps.pickSaveTarget(deps.windowFor(event.sender), join(root, path))
      if (!picked) return null
      const saved = await saveProjectFileAs(root, path, picked, content)
      if (saved !== path) await removeFile(docStateFile(docStateDir, { kind: 'local', path }, root))
      if (project.file !== null) return openAlone(event.sender, join(root, saved))
      return { project: await info(project), path: saved }
    },
  )

  handle(IpcChannel.createFile, z.tuple([RelativePathSchema]), async (event, [path]) =>
    createProjectFile(rootFor(event, path), path),
  )

  handle(
    IpcChannel.renameFile,
    z.tuple([RelativePathSchema, RelativePathSchema]),
    async (event, [from, to]) => {
      const { root, file } = projectOf(event)
      if (file !== null) throw new Error('Open the folder first to rename files in it')
      await renameProjectFile(root, from, to)
      const draft = (path: string) => docStateFile(docStateDir, { kind: 'local', path }, root)
      await moveBytes(draft(from), draft(to))
    },
  )

  handle(
    IpcChannel.searchProject,
    z.tuple([SearchQuerySchema, z.array(OpenTextSchema)]),
    async (event, [query, open]) => {
      const project = projectOf(event)
      const { sender } = event
      checkQuery(query)
      searches.get(sender.id)?.abort()
      const abort = new AbortController()
      searches.set(sender.id, abort)
      try {
        const paths = documentPaths((await info(project)).tree)
        if (abort.signal.aborted) return { files: [], truncated: true }
        const worker = deps.startSearch({ root: project.root, paths, query, open })
        return await runSearch(worker, abort.signal)
      } finally {
        if (searches.get(sender.id) === abort) searches.delete(sender.id)
      }
    },
  )

  handle(IpcChannel.trashFile, z.tuple([RelativePathSchema]), async (event, [path]) =>
    trashProjectFile(rootFor(event, path), path, deps.trashItem),
  )

  handle(IpcChannel.showFileMenu, z.tuple([RelativePathSchema]), async (event, [path]) => {
    const absolute = await listedFile(rootFor(event, path), path)
    let choice: FileMenuChoice | null = null
    const template = fileMenuTemplate(projectOf(event).file === null, {
      choose: (chosen) => (choice = chosen),
      reveal: () => deps.revealFile(absolute),
      copyPath: () => deps.copyText(absolute),
      copyRelativePath: () => deps.copyText(path),
    })
    await deps.popUp(deps.windowFor(event.sender), template)
    return choice
  })

  // Not `rootFor`: a document opened on its own may still show the images around it.
  handle(IpcChannel.readAsset, z.tuple([RelativePathSchema]), async (event, [path]) =>
    readProjectAsset(projectOf(event).root, path),
  )

  handle(
    IpcChannel.writeAsset,
    z.tuple([RelativePathSchema, AssetSchema]),
    async (event, [path, bytes]) => {
      const { root, file } = projectOf(event)
      if (file !== null) throw new Error('Open the folder first to add images to it')
      return writeProjectAsset(root, path, bytes)
    },
  )

  handle(
    IpcChannel.exportDocument,
    z.tuple([ExportFormatSchema, ExportPageSchema, ExportTitleSchema]),
    async (event, [format, html, title]) => {
      if (format === 'print') return deps.paper.print(html)
      const picked = await deps.pickExportTarget(
        deps.windowFor(event.sender),
        format,
        join(projects.get(event.sender.id)?.root ?? '', exportName(title, format)),
      )
      if (!picked) return false
      const write = async () =>
        writeExport(picked, format, format === 'pdf' ? await deps.paper.pdf(html) : html)
      await finish(write())
      return true
    },
  )

  handle(IpcChannel.openExternal, z.tuple([ExternalUrlSchema]), async (_event, [url]) =>
    deps.openExternal(url),
  )

  const stateFile = (event: IpcMainInvokeEvent, ref: DocRef): string =>
    docStateFile(docStateDir, ref, ref.kind === 'local' ? rootFor(event, ref.path) : null)

  handle(IpcChannel.loadDocState, z.tuple([DocRefSchema]), async (event, [ref]) =>
    loadBytes(stateFile(event, ref)),
  )

  handle(
    IpcChannel.storeDocState,
    z.tuple([DocRefSchema, DocStateSchema]),
    async (event, [ref, state]) => {
      return finish(storeBytes(stateFile(event, ref), state))
    },
  )

  const keyFile = join(deps.userDataDir, 'key.bin')
  let key: KeyObject | null = null
  const machineKey = async (): Promise<KeyObject | null> =>
    (key ??= await loadKey(keyFile, deps.cipher))
  const adopt = async (next: KeyObject) => {
    await storeKey(keyFile, deps.cipher, next)
    key = next
    return keyInfo(next)
  }

  handle(IpcChannel.keyInfo, NoArgs, async () => {
    const current = await machineKey()
    return current ? keyInfo(current) : null
  })

  handle(IpcChannel.generateKey, NoArgs, async () => {
    // Replacing a key could lock its owner out of their accounts; importing is deliberate.
    if (await machineKey()) throw new Error('This machine already has a key.')
    return adopt(generateKey())
  })

  handle(IpcChannel.importKey, NoArgs, async (event) => {
    const file = await deps.pickKeyFile(deps.windowFor(event.sender), 'import')
    if (!file) return null
    if ((await stat(file)).size > MAX_KEY_FILE_BYTES) throw new Error('That file is not a key.')
    return adopt(parsePrivateKey(await readFile(file, 'utf8')))
  })

  handle(IpcChannel.exportKey, NoArgs, async (event) => {
    const current = await machineKey()
    if (!current) throw new Error('This machine has no key yet.')
    const file = await deps.pickKeyFile(deps.windowFor(event.sender), 'export')
    if (!file) return false
    await writeFile(file, exportPrivateKey(current), { mode: 0o600 })
    await chmod(file, 0o600) // also when the file existed with looser permissions
    return true
  })

  handle(IpcChannel.signLogin, z.tuple([NonceSchema]), async (_event, [nonce]) => {
    const origin = deps.server.current()
    if (!origin) throw new Error('Choose a server first.')
    const current = await machineKey()
    if (!current) throw new Error('This machine has no key yet.')
    return {
      publicKey: keyInfo(current).publicKey,
      origin,
      signature: signLogin(current, origin, nonce),
    }
  })

  // The browser does the provider's sign-in; only the chosen server's start URL is ever opened.
  handle(IpcChannel.oauthSignIn, z.tuple([ProviderIdSchema]), async (_event, [provider]) => {
    const server = deps.server.current()
    if (!server) throw new Error('Choose a server first.')
    const { verifier, challenge } = pkce()
    const { port, code } = await loopback()
    const start = new URL(`/api/oauth/${provider}/start`, server)
    start.search = new URLSearchParams({ port: String(port), code_challenge: challenge }).toString()
    await deps.openExternal(start.href)
    return { code: await code, verifier }
  })

  handle(IpcChannel.getServer, NoArgs, async () => deps.server.current())

  handle(IpcChannel.setServer, z.tuple([ServerUrlSchema.nullable()]), async (_event, [url]) =>
    deps.server.change(url),
  )

  handle(
    IpcChannel.setSpellcheckLanguages,
    z.tuple([SpellcheckLanguagesSchema]),
    async (_event, [languages]) => deps.setSpellcheckLanguages(languages),
  )

  handle(IpcChannel.listInstalledThemes, NoArgs, async () => deps.themes.list())

  handle(IpcChannel.readInstalledTheme, z.tuple([InstalledThemeIdSchema]), async (_event, [id]) =>
    deps.themes.read(id),
  )

  handle(IpcChannel.setBackground, z.tuple([BackgroundSchema]), async (event, [color]) =>
    deps.windowFor(event.sender)?.setBackgroundColor(color),
  )

  handle(IpcChannel.setFormatting, z.tuple([z.boolean()]), async (event, [on]) =>
    deps.setFormatting(event.sender, on),
  )

  // Every window says so when it starts, so only a real change may reload them.
  handle(IpcChannel.setRemoteImages, z.tuple([z.boolean()]), async (_event, [allowed]) => {
    if (allowed !== deps.remoteImages.current()) await deps.remoteImages.change(allowed)
  })

  handle(IpcChannel.loadCredentials, NoArgs, async () => {
    const file = credentials()
    return file ? loadCredentials(file, deps.cipher) : null
  })

  handle(IpcChannel.storeCredentials, z.tuple([CredentialsSchema]), async (_event, [value]) => {
    const file = credentials()
    if (!file) throw new Error('Choose a server first')
    await storeCredentials(file, deps.cipher, value)
  })

  handle(IpcChannel.clearCredentials, NoArgs, async () => {
    const file = credentials()
    if (file) await removeFile(file)
  })

  return {
    openLaunchTarget(sender, target) {
      attach(sender, target.root, target.file)
    },
    pendingWrites: () => (writes.size > 0 ? Promise.allSettled(writes) : null),
  }
}
