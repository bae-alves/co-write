import {
  COLLAB_PATH,
  type DocRef,
  type OpenedFile,
  type Role,
  type WsTicketRequest,
  type WsTicketResponse,
} from '@co-write/shared'
import { Awareness } from 'y-protocols/awareness'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'
import { endedAs, withPlainEndings } from '@/kit/line-endings'
import { ApiError, apiRequest, desktopApi, requireApi, serverUrl } from '@/server/repository'

/** What CodeMirror binds to. The Y.Doc itself never leaves this file. */
export interface Binding {
  readonly ytext: Y.Text
  readonly awareness: Awareness
  readonly undoManager: Y.UndoManager
}

export interface UserInfo {
  readonly name: string
  readonly color: string
}

export interface Peer extends UserInfo {
  readonly clientId: number
}

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected'

interface BaseSession {
  readonly binding: Binding
  text(): string
  /** Fires after every change, local or remote. Returns an unsubscribe function. */
  onTextChange(listener: (text: string) => void): () => void
  /** Replaces the whole text in one transaction that undo does not track. */
  replaceText(text: string): void
  /** Writes what is not persisted yet. */
  flush(): Promise<void>
  /** Stops syncing and flushes the locally persisted state. */
  close(): Promise<void>
}

export interface LocalSession extends BaseSession {
  readonly kind: 'local'
  readonly path: string
  /** The file content as last read from or written to disk, with the line endings it has there. */
  baseText(): string
  /** Whether saving would change the file. */
  isDirty(): boolean
  save(): Promise<void>
  /** Saves only if the file still reads `baseText`; false if it does not. */
  saveUnchanged(): Promise<boolean>
  /** Asks where to save the text and writes it there; this session stays with its own file. */
  saveAs(): Promise<OpenedFile | null>
  readDisk(): Promise<string>
  /** Adopts `text` as both the content and the new on-disk base. */
  reload(text: string): void
  /** Like `reload`, but as an edit that can be undone. */
  revert(text: string): void
}

/** What a shared document is made of. */
export interface SharedFile {
  readonly text: string
  /** With its extension, which tells what it is. Null for Markdown, as any other document is. */
  readonly name: string | null
}

export interface RemoteSession extends BaseSession {
  readonly kind: 'remote'
  readonly docId: string
  onStatus(listener: (status: ConnectionStatus) => void): () => void
  onSynced(listener: () => void): () => void
  /** The name of the file it was made of, if that was not Markdown. Syncs along with the text. */
  fileName(): string | null
  onFileName(listener: () => void): () => void
  /** Makes this document, which is empty, out of a file. */
  fill(file: SharedFile): void
  /** The server ended the session for good (4401/4403/4404); no reconnect follows. */
  onClosed(listener: (code: number, reason: string) => void): () => void
  onPeers(listener: (peers: readonly Peer[]) => void): () => void
  /** The server told us our role on (re)connecting; it can change while the document is open. */
  onRole(listener: (role: Role) => void): () => void
}

export interface DocumentRepository {
  openLocal(path: string, user: UserInfo): Promise<LocalSession>
  /** `token` is null on servers without accounts. */
  openRemote(docId: string, token: string | null, user: UserInfo): Promise<RemoteSession>
}

/** Transaction origins. Only edits made through CodeMirror and reverting are undoable. */
const DISK = Symbol('disk')
const REVERT = Symbol('revert')
const PERSISTENCE = Symbol('persistence')
const PERSIST_DELAY_MS = 400

/**
 * The document text and what else there is to know: for local files `base`, the content on disk that
 * the draft was started from; for shared documents `file`, the name of the file they were made of.
 */
const TEXT = 'content'
const META = 'meta'

function newBinding(doc: Y.Doc, user: UserInfo): Binding {
  const awareness = new Awareness(doc)
  awareness.setLocalStateField('user', {
    name: user.name,
    color: user.color,
    colorLight: `${user.color}33`,
  })
  const ytext = doc.getText(TEXT)
  // Tracked origins are added by the CodeMirror binding (y-codemirror.next).
  const undoManager = new Y.UndoManager(ytext, { trackedOrigins: new Set([REVERT]) })
  return { ytext, awareness, undoManager }
}

/** Saves the doc's Yjs state through main, at most every 400 ms while it changes. */
function persistDoc(doc: Y.Doc, ref: DocRef) {
  const api = desktopApi()
  let timer: ReturnType<typeof setTimeout> | undefined
  let dirty = false
  const flush = async () => {
    clearTimeout(timer)
    timer = undefined
    if (!dirty || !api) return
    dirty = false
    await api.storeDocState(ref, Y.encodeStateAsUpdate(doc)).catch(() => {
      dirty = true
    })
  }
  const onUpdate = (_update: Uint8Array, origin: unknown) => {
    if (origin === PERSISTENCE) return
    dirty = true
    timer ??= setTimeout(() => void flush(), PERSIST_DELAY_MS)
  }
  doc.on('update', onUpdate)
  return {
    load: async () => {
      const state = await api?.loadDocState(ref).catch(() => null)
      if (state) Y.applyUpdate(doc, state, PERSISTENCE)
      return Boolean(state)
    },
    flush,
    close: async () => {
      doc.off('update', onUpdate)
      await flush()
    },
  }
}

function baseSession(
  doc: Y.Doc,
  binding: Binding,
  persistence: Pick<BaseSession, 'flush' | 'close'>,
) {
  return {
    binding,
    text: () => binding.ytext.toString(),
    onTextChange(listener: (text: string) => void) {
      const observer = () => listener(binding.ytext.toString())
      binding.ytext.observe(observer)
      return () => binding.ytext.unobserve(observer)
    },
    replaceText(text: string) {
      doc.transact(() => {
        binding.ytext.delete(0, binding.ytext.length)
        binding.ytext.insert(0, text)
      }, DISK)
    },
    flush: persistence.flush,
    async close() {
      binding.awareness.setLocalState(null)
      binding.awareness.destroy()
      binding.undoManager.destroy()
      await persistence.close()
      doc.destroy()
    },
  }
}

/** A ticket refused with these statuses means the same as the socket closing with these codes. */
const REFUSED: Record<number, number> = { 401: 4401, 403: 4403, 404: 4404 }

/**
 * A WebSocket that first trades the session for a single-use ticket, then connects with it.
 * y-websocket constructs one per (re)connect, so each attempt gets a fresh ticket, and the token
 * itself never appears in a URL. A refused ticket closes the socket like the server would.
 */
export function ticketSocket(ticket: () => Promise<string>) {
  return class TicketSocket {
    readonly OPEN = WebSocket.OPEN
    binaryType: BinaryType = 'arraybuffer'
    onopen: ((event: Event) => void) | null = null
    onmessage: ((event: MessageEvent) => void) | null = null
    onclose: ((event: CloseEvent | { code: number; reason: string }) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    private socket: WebSocket | null = null
    private closed = false

    constructor(url: string) {
      ticket().then(
        (value) => {
          if (this.closed) return
          const socket = new WebSocket(
            `${url}${url.includes('?') ? '&' : '?'}ticket=${encodeURIComponent(value)}`,
          )
          socket.binaryType = this.binaryType
          socket.onopen = (event) => this.onopen?.(event)
          socket.onmessage = (event) => this.onmessage?.(event)
          socket.onclose = (event) => this.onclose?.(event)
          socket.onerror = (event) => this.onerror?.(event)
          this.socket = socket
        },
        (error: unknown) => {
          if (this.closed) return
          const code = (error instanceof ApiError && REFUSED[error.status]) || 1006
          this.onclose?.({ code, reason: error instanceof Error ? error.message : '' })
        },
      )
    }

    get readyState(): number {
      return this.socket?.readyState ?? WebSocket.CONNECTING
    }

    send(data: Uint8Array): void {
      this.socket?.send(data)
    }

    close(): void {
      this.closed = true
      this.socket?.close()
    }
  }
}

export function createDocumentRepository(server: () => string | null): DocumentRepository {
  return {
    async openLocal(path, user) {
      const api = requireApi('Local files need the desktop app')
      const disk = await api.readFile(path)
      const doc = new Y.Doc()
      const persistence = persistDoc(doc, { kind: 'local', path })
      await persistence.load()
      const meta = doc.getMap<string>(META)
      const baseText = () => meta.get('base') ?? ''
      /** `baseText` as the editor would have it; asked for on every key. */
      let plain = { of: '', text: '' }
      const plainBaseText = () => {
        const of = baseText()
        if (plain.of !== of) plain = { of, text: withPlainEndings(of) }
        return plain.text
      }
      const binding = newBinding(doc, user)
      const base = baseSession(doc, binding, persistence)
      const adopt = (text: string, origin: symbol) =>
        doc.transact(() => {
          base.replaceText(withPlainEndings(text))
          meta.set('base', text)
        }, origin)
      // A saved draft only applies to the file content it was started from.
      if (meta.get('base') !== disk) adopt(disk, DISK)
      else if (base.text().includes('\r')) base.replaceText(withPlainEndings(base.text()))
      const content = () => endedAs(baseText(), base.text())
      const write = async (over: string | null) => {
        const written = content()
        const saved = await api.saveFile(path, written, over)
        if (saved) doc.transact(() => meta.set('base', written), DISK)
        return saved
      }
      return {
        ...base,
        kind: 'local',
        path,
        baseText,
        isDirty: () => base.text() !== plainBaseText(),
        save: async () => void (await write(null)),
        saveUnchanged: () => write(baseText()),
        async saveAs() {
          await base.flush()
          return api.saveFileAs(path, content())
        },
        readDisk: () => api.readFile(path),
        reload: (text) => adopt(text, DISK),
        revert(text) {
          binding.undoManager.stopCapturing()
          adopt(text, REVERT)
          binding.undoManager.stopCapturing()
        },
      }
    },

    async openRemote(docId, token, user) {
      const url = server()
      if (!url) throw new Error('Choose a server first.')
      const wsBase = new URL(COLLAB_PATH, url.replace(/^http/, 'ws')).href
      const doc = new Y.Doc()
      const persistence = persistDoc(doc, { kind: 'remote', docId })
      await persistence.load()
      const binding = newBinding(doc, user)
      const roles = new Set<(role: Role) => void>()
      // Servers without accounts need no ticket.
      const socket =
        token === null
          ? WebSocket
          : ticketSocket(async () => {
              const body: WsTicketRequest = { documentId: docId }
              const answer = await apiRequest<WsTicketResponse>('/api/ws-ticket', {
                method: 'POST',
                token,
                body,
              })
              roles.forEach((listener) => listener(answer.role))
              return answer.ticket
            })
      const provider = new WebsocketProvider(wsBase, encodeURIComponent(docId), doc, {
        WebSocketPolyfill: socket as typeof WebSocket,
        awareness: binding.awareness,
        disableBc: true,
        maxBackoffTime: 10_000,
      })
      const base = baseSession(doc, binding, persistence)
      const meta = doc.getMap(META)

      const peers = (): Peer[] =>
        [...binding.awareness.getStates()]
          .filter(([clientId]) => clientId !== doc.clientID)
          .flatMap(([clientId, state]) => {
            const peer = (state as { user?: Partial<UserInfo> }).user
            return peer?.name && peer.color
              ? [{ clientId, name: peer.name, color: peer.color }]
              : []
          })

      return {
        ...base,
        kind: 'remote',
        docId,
        onStatus(listener) {
          const handler = ({ status }: { status: ConnectionStatus }) => listener(status)
          provider.on('status', handler)
          return () => provider.off('status', handler)
        },
        onSynced(listener) {
          const handler = (synced: boolean) => synced && listener()
          provider.on('sync', handler)
          return () => provider.off('sync', handler)
        },
        fileName() {
          const name = meta.get('file') // from someone else, so it could be anything
          return typeof name === 'string' ? name : null
        },
        onFileName(listener) {
          meta.observe(listener)
          return () => meta.unobserve(listener)
        },
        fill({ text, name }) {
          doc.transact(() => {
            base.replaceText(text)
            if (name !== null) meta.set('file', name)
          }, DISK)
        },
        onClosed(listener) {
          const handler = ({ code, reason }: { code: number; reason: string }) =>
            listener(code, reason)
          provider.on('closed', handler)
          return () => provider.off('closed', handler)
        },
        onPeers(listener) {
          const handler = () => listener(peers())
          binding.awareness.on('change', handler)
          return () => binding.awareness.off('change', handler)
        },
        onRole(listener) {
          roles.add(listener)
          return () => roles.delete(listener)
        },
        async close() {
          provider.destroy()
          await base.close()
        },
      }
    },
  }
}

export const documentRepository = createDocumentRepository(serverUrl)
