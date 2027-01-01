import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  safeStorage,
  session,
  shell,
  type OpenDialogOptions,
  type SaveDialogOptions,
  type WebContents,
} from 'electron'
import {
  extensionsOf,
  IpcChannel,
  isTextKind,
  USED_BEFORE,
  type MenuCommand,
} from '@co-write/shared'
import { contextMenuTemplate, type ContextMenuActions } from './context-menu'
import { buildCsp } from './csp'
import { createPaper } from './export'
import { registerIpc } from './ipc'
import { commandItems, enableFormats, menuTemplate } from './menu'
import { launchTarget } from './project'
import { APP_ORIGIN, APP_SCHEME, resolveAppAsset } from './protocol'
import { openRecent } from './recent'
import { keepSpellcheckOffline, seedDictionaries } from './spellcheck'
import { loadRemoteImages, loadServer, storeRemoteImages, storeServer, usedBefore } from './storage'
import { sandboxProblem } from './sandbox'
import { createVsCodeThemes } from './vscode-themes'
import createSearchWorker from './search-worker?nodeWorker'
import icon from '../../resources/icon.png?asset'

const DEV_URL = process.env['ELECTRON_RENDERER_URL']
const RENDERER_DIR = join(__dirname, '../renderer')

// One process: launching again (another file from the file manager) opens a window here.
if (!app.requestSingleInstanceLock()) app.exit()

/** Asked here, as this start leaves its own traces from `ready` on. */
const wasUsedBefore = usedBefore(app.getPath('userData'))

// Must happen before `ready`: `app://` behaves like https (secure context, fetch, origin).
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

/** Where paper isn't A4. */
const LETTER_COUNTRIES: ReadonlySet<string> = new Set(['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE'])

/** Menu items that act on the document are forwarded to the focused window's renderer. */
const sendCommand = (command: MenuCommand): void =>
  BrowserWindow.getFocusedWindow()?.webContents.send(IpcChannel.menuCommand, command)

/** The file or folder the user picks; null if they cancel. */
async function askForFile(
  window: BrowserWindow | null,
  options: OpenDialogOptions,
): Promise<string | null> {
  const { canceled, filePaths } = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options)
  return canceled ? null : (filePaths[0] ?? null)
}

async function askWhereToSave(
  window: BrowserWindow | null,
  options: SaveDialogOptions,
): Promise<string | null> {
  const { canceled, filePath } = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options)
  return canceled ? null : filePath || null
}

/** The pages with a document that can be formatted. */
const formatting = new WeakSet<WebContents>()

/** Of VS Code and of its build without Microsoft's parts. */
const EXTENSION_DIRS = ['.vscode/extensions', '.vscode-oss/extensions']

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 640,
    minHeight: 400,
    show: false,
    title: 'co-write',
    backgroundColor: '#1e1e1e', // Classic Dark's, until the page says what its own is
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: true,
      additionalArguments: wasUsedBefore ? [USED_BEFORE] : [],
    },
  })

  win.once('ready-to-show', () => win.show())

  // The renderer never opens windows or navigates away from the app.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('will-attach-webview', (event) => event.preventDefault())

  win.webContents.on('context-menu', (_event, params) => {
    const send = (command: MenuCommand) => win.webContents.send(IpcChannel.menuCommand, command)
    const formats = formatting.has(win.webContents) ? commandItems('format', send) : []
    const actions = {
      replaceMisspelling: (word) => win.webContents.replaceMisspelling(word),
      addToDictionary: (word) => win.webContents.session.addWordToSpellCheckerDictionary(word),
      openExternal: (url) => void shell.openExternal(url),
      copyText: (text) => clipboard.writeText(text),
    } satisfies ContextMenuActions
    const template = contextMenuTemplate(params, actions, formats)
    if (template.length > 0) Menu.buildFromTemplate(template).popup({ window: win })
  })

  void win.loadURL(DEV_URL ?? `${APP_ORIGIN}/index.html`)
  return win
}

void app.whenReady().then(async () => {
  const problem = sandboxProblem(app)
  if (problem) {
    console.error(`co-write does not open. ${problem}`)
    dialog.showErrorBox('co-write does not open', problem)
    app.exit(1)
    return
  }

  // The server the user chose; the CSP lets the renderer reach it and nothing else.
  const serverFile = join(app.getPath('userData'), 'server.json')
  let server = await loadServer(serverFile)
  const remoteImagesFile = join(app.getPath('userData'), 'remote-images.json')
  let remoteImages = await loadRemoteImages(remoteImagesFile)
  const csp = () => buildCsp({ dev: Boolean(DEV_URL), serverOrigin: server, remoteImages })
  /** A page keeps the CSP it loaded with, so a change of it only counts after this. */
  const reloadWindows = () => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.reload()
  }
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp()] },
    })
  })
  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppAsset(RENDERER_DIR, request.url)
    if (!file) return new Response('Not found', { status: 404 })
    const response = await net.fetch(pathToFileURL(file).href)
    const headers = new Headers(response.headers)
    headers.set('Content-Security-Policy', csp())
    return new Response(response.body, { status: response.status, headers })
  })
  // No camera, microphone, notifications, … for the renderer.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  )

  keepSpellcheckOffline(session.defaultSession)
  await seedDictionaries(
    app.isPackaged
      ? join(process.resourcesPath, 'dictionaries')
      : join(app.getAppPath(), 'resources/dictionaries'),
    join(app.getPath('userData'), 'Dictionaries'),
  ).catch((error: unknown) => console.error('No spelling dictionaries:', error))

  let menus = 0
  const showMenu = async () => {
    const menu = ++menus
    const folders = await recent.list()
    if (menu !== menus) return // a newer one is on its way
    const template = menuTemplate({
      isDev: Boolean(DEV_URL),
      send: sendCommand,
      recent: folders,
      openRecent: (id) =>
        BrowserWindow.getFocusedWindow()?.webContents.send(IpcChannel.recentChosen, id),
    })
    Menu.setApplicationMenu(Menu.buildFromTemplate(template))
    const focused = BrowserWindow.getFocusedWindow()
    enableFormats(
      Menu.getApplicationMenu(),
      focused !== null && formatting.has(focused.webContents),
    )
  }
  const recent = await openRecent(join(app.getPath('userData'), 'recent.json'), {
    home: homedir(),
    changed: () => void showMenu(),
  })

  const ipc = registerIpc({
    ipcMain,
    windowFor: (sender) => BrowserWindow.fromWebContents(sender),
    pickFolder: (window) =>
      askForFile(window, { title: 'Open Folder', properties: ['openDirectory'] }),
    pickFile: (window) =>
      askForFile(window, {
        title: 'Open File',
        filters: [
          { name: 'Documents and images', extensions: extensionsOf(() => true) },
          { name: 'All files', extensions: ['*'] }, // also those without an extension
        ],
        properties: ['openFile'],
      }),
    pickSaveTarget: (window, suggestion) =>
      askWhereToSave(window, {
        title: 'Save As',
        filters: [{ name: 'Documents', extensions: extensionsOf(isTextKind) }],
        defaultPath: suggestion,
        properties: ['showOverwriteConfirmation'],
      }),
    pickExportTarget: (window, format, suggestion) =>
      askWhereToSave(window, {
        title: `Export as ${format.toUpperCase()}`,
        filters: [{ name: format.toUpperCase(), extensions: [format] }],
        defaultPath: suggestion,
        properties: ['showOverwriteConfirmation'],
      }),
    paper: createPaper(
      { BrowserWindow, session },
      LETTER_COUNTRIES.has(app.getLocaleCountryCode()) ? 'Letter' : 'A4',
    ),
    pickKeyFile: async (window, purpose) => {
      const filters = [{ name: 'PEM key', extensions: ['pem'] }]
      if (purpose === 'import') {
        return askForFile(window, { title: 'Import Key', filters, properties: ['openFile'] })
      }
      return askWhereToSave(window, {
        title: 'Export Private Key',
        filters,
        defaultPath: 'co-write-key.pem',
      })
    },
    openExternal: (url) => shell.openExternal(url),
    popUp: (window, template) =>
      new Promise((resolve) =>
        Menu.buildFromTemplate(template).popup({
          ...(window && { window }),
          // Not at once: the click on an item may come right after the menu has closed.
          callback: () => setImmediate(resolve),
        }),
      ),
    revealFile: (path) => shell.showItemInFolder(path),
    copyText: (text) => clipboard.writeText(text),
    recent,
    themes: createVsCodeThemes(EXTENSION_DIRS.map((dir) => join(homedir(), dir))),
    startSearch: (job) => createSearchWorker({ workerData: job }),
    trashItem: (path) => shell.trashItem(path),
    setSpellcheckLanguages: (languages) =>
      session.defaultSession.setSpellCheckerLanguages([...languages]),
    setFormatting: (sender, on) => {
      if (on) formatting.add(sender)
      else formatting.delete(sender)
      // With the focus nowhere, it is right for now: the next window to get it says its own.
      const focused = BrowserWindow.getFocusedWindow()?.webContents ?? sender
      if (focused === sender) enableFormats(Menu.getApplicationMenu(), on)
    },
    appOrigin: DEV_URL ? new URL(DEV_URL).origin : APP_ORIGIN,
    userDataDir: app.getPath('userData'),
    cipher: {
      get available() {
        return safeStorage.isEncryptionAvailable()
      },
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (bytes) => safeStorage.decryptString(Buffer.from(bytes)),
    },
    server: {
      current: () => server,
      async change(url) {
        await storeServer(serverFile, url)
        server = url
        reloadWindows()
      },
    },
    remoteImages: {
      current: () => remoteImages,
      async change(allowed) {
        remoteImages = allowed // first: other windows are about to ask for the same
        await storeRemoteImages(remoteImagesFile, allowed)
        reloadWindows()
      },
    },
  })
  await showMenu()

  app.on('browser-window-focus', (_event, window) =>
    enableFormats(Menu.getApplicationMenu(), formatting.has(window.webContents)),
  )

  // Closing windows flushes their drafts; let those writes land before the process exits.
  app.on('will-quit', (event) => {
    const writes = ipc.pendingWrites()
    if (!writes) return
    event.preventDefault()
    void writes.then(() => app.quit())
  })

  // argv is `co-write [path]` packaged and `electron . [path]` in development.
  const openWindow = async (argv: readonly string[], cwd: string): Promise<void> => {
    const target = await launchTarget(argv.slice(app.isPackaged ? 1 : 2), cwd)
    const win = createWindow()
    if (target) ipc.openLaunchTarget(win.webContents, target)
  }
  app.on('second-instance', (_event, argv, cwd) => void openWindow(argv, cwd))
  void openWindow(process.argv, process.cwd())
})

// Linux only: closing the last window quits.
app.on('window-all-closed', () => app.quit())
