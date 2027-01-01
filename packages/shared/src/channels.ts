/**
 * The IPC contract between the renderer (via preload) and the main process.
 *
 * Every request channel has a payload schema; main parses every payload with it before acting
 * (the renderer is treated as untrusted). The preload exposes exactly the functions in
 * `CoWriteApi`: no raw `ipcRenderer`, no generic `invoke(channel, ...)`.
 *
 * Kept free of runtime dependencies: the sandboxed preload imports only this file.
 */
export const IpcChannel = {
  openProject: 'project:open',
  openFile: 'project:open-file',
  listProject: 'project:list',
  openFileFolder: 'project:open-file-folder',
  recentFolders: 'project:recent',
  openRecent: 'project:open-recent',
  readFile: 'file:read',
  saveFile: 'file:save',
  saveFileAs: 'file:save-as',
  createFile: 'file:create',
  renameFile: 'file:rename',
  trashFile: 'file:trash',
  showFileMenu: 'file:show-menu',
  searchProject: 'project:search',
  readAsset: 'asset:read',
  writeAsset: 'asset:write',
  exportDocument: 'document:export',
  openExternal: 'link:open-external',
  loadDocState: 'doc-state:load',
  storeDocState: 'doc-state:store',
  oauthSignIn: 'oauth:sign-in',
  getServer: 'server:get',
  setServer: 'server:set',
  keyInfo: 'key:info',
  generateKey: 'key:generate',
  importKey: 'key:import',
  exportKey: 'key:export',
  signLogin: 'key:sign-login',
  loadCredentials: 'credentials:load',
  storeCredentials: 'credentials:store',
  clearCredentials: 'credentials:clear',
  setSpellcheckLanguages: 'spellcheck:set-languages',
  setRemoteImages: 'images:set-remote',
  setFormatting: 'menu:set-formatting',
  listInstalledThemes: 'theme:list-installed',
  readInstalledTheme: 'theme:read-installed',
  setBackground: 'window:set-background',
  /** main → renderer: the project tree or a file in it changed on disk. */
  projectChanged: 'project:changed',
  /** main → renderer: a recent folder was chosen in the native menu. */
  recentChosen: 'project:recent-chosen',
  /** main → renderer: a native menu item was chosen. */
  menuCommand: 'menu:command',
} as const

/** What main starts a page's process with if the app was used before. */
export const USED_BEFORE = '--co-write-used-before'
