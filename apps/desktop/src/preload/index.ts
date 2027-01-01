import type { CoWriteApi, MenuCommand, ProjectChange } from '@co-write/shared'
import { IpcChannel, USED_BEFORE } from '@co-write/shared/channels'
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

/**
 * The renderer's entire view of the privileged world. Each function maps to one validated
 * handler in main; nothing generic (no channel names, no raw ipcRenderer) crosses the bridge.
 */
/** Electron prefixes errors from main ("Error invoking remote method 'x': Error: …"); drop that. */
async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return await ipcRenderer.invoke(channel, ...args)
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    throw new Error(text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ''), {
      cause: error,
    })
  }
}

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, value: T) => listener(value)
  ipcRenderer.on(channel, wrapped)
  return () => {
    ipcRenderer.removeListener(channel, wrapped)
  }
}

const api: CoWriteApi = {
  usedBefore: process.argv.includes(USED_BEFORE),
  openProject: () => invoke(IpcChannel.openProject),
  openFile: () => invoke(IpcChannel.openFile),
  listProject: () => invoke(IpcChannel.listProject),
  openFileFolder: () => invoke(IpcChannel.openFileFolder),
  recentFolders: () => invoke(IpcChannel.recentFolders),
  openRecent: (id) => invoke(IpcChannel.openRecent, id),
  readFile: (path) => invoke(IpcChannel.readFile, path),
  saveFile: (path, content, base) => invoke(IpcChannel.saveFile, path, content, base),
  saveFileAs: (path, content) => invoke(IpcChannel.saveFileAs, path, content),
  createFile: (path) => invoke(IpcChannel.createFile, path),
  renameFile: (from, to) => invoke(IpcChannel.renameFile, from, to),
  searchProject: (query, open) => invoke(IpcChannel.searchProject, query, open),
  trashFile: (path) => invoke(IpcChannel.trashFile, path),
  showFileMenu: (path) => invoke(IpcChannel.showFileMenu, path),
  setRemoteImages: (allowed) => invoke(IpcChannel.setRemoteImages, allowed),
  readAsset: (path) => invoke(IpcChannel.readAsset, path),
  writeAsset: (path, bytes) => invoke(IpcChannel.writeAsset, path, bytes),
  exportDocument: (format, html, title) => invoke(IpcChannel.exportDocument, format, html, title),
  openExternal: (url) => invoke(IpcChannel.openExternal, url),
  loadDocState: (ref) => invoke(IpcChannel.loadDocState, ref),
  storeDocState: (ref, state) => invoke(IpcChannel.storeDocState, ref, state),
  oauthSignIn: (provider) => invoke(IpcChannel.oauthSignIn, provider),
  getServer: () => invoke(IpcChannel.getServer),
  setServer: (url) => invoke(IpcChannel.setServer, url),
  keyInfo: () => invoke(IpcChannel.keyInfo),
  generateKey: () => invoke(IpcChannel.generateKey),
  importKey: () => invoke(IpcChannel.importKey),
  exportKey: () => invoke(IpcChannel.exportKey),
  signLogin: (nonce) => invoke(IpcChannel.signLogin, nonce),
  loadCredentials: () => invoke(IpcChannel.loadCredentials),
  storeCredentials: (credentials) => invoke(IpcChannel.storeCredentials, credentials),
  clearCredentials: () => invoke(IpcChannel.clearCredentials),
  listInstalledThemes: () => invoke(IpcChannel.listInstalledThemes),
  readInstalledTheme: (id) => invoke(IpcChannel.readInstalledTheme, id),
  setBackground: (color) => invoke(IpcChannel.setBackground, color),
  setFormatting: (on) => invoke(IpcChannel.setFormatting, on),
  setSpellcheckLanguages: (languages) => invoke(IpcChannel.setSpellcheckLanguages, languages),
  onProjectChanged: (listener) => subscribe<ProjectChange>(IpcChannel.projectChanged, listener),
  onRecentChosen: (listener) => subscribe<string>(IpcChannel.recentChosen, listener),
  onMenuCommand: (listener) => subscribe<MenuCommand>(IpcChannel.menuCommand, listener),
}

contextBridge.exposeInMainWorld('api', api)
