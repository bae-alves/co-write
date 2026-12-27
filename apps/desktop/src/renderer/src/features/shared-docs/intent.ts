import type { DocRef, DocumentSummary, MemberRequest, Role } from '@co-write/shared'
import { accountIntents } from '@/features/account/intent'
import { useAccount } from '@/features/account/model'
import { documentIntents, type SharedFile } from '@/features/document/intent'
import { isRemoteOpen, useDocument } from '@/features/document/model'
import { workbenchIntents } from '@/features/workbench/intent'
import { ApiError } from '@/server/repository'
import { useSharedDocs, useTrash, type SharedDocs } from './model'
import { sharedDocsRepository, type SharedDocsRepository } from './repository'

export interface SharedDocsDeps {
  readonly model: typeof useSharedDocs
  readonly trash: typeof useTrash
  readonly repository: SharedDocsRepository
  readonly account: typeof useAccount
  readonly document: typeof useDocument
  readonly documents: {
    openRemote(docId: string, title: string, role: Role, seed?: SharedFile): Promise<void>
    text(): string | null
    closeDocument(ref: DocRef): Promise<boolean>
    /** Closes all documents of the server. */
    closeShared(): Promise<void>
  }
  readonly sessionRejected: () => void
  readonly revealSource: () => void
  readonly openDialog: (kind: 'delete-shared' | 'trash') => void
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export function createSharedDocsIntents(deps: SharedDocsDeps) {
  const { model, repository } = deps
  const go = (next: SharedDocs) => model.getState().go(next)
  const docsNow = () => {
    const now = model.getState().state
    return now.tag === 'hidden' ? [] : now.docs
  }
  /** The signed-in user; `token` is null on servers without accounts. */
  const session = () => {
    const account = deps.account.getState().state
    return account.tag === 'signedIn' ? account : null
  }
  const username = (): string | null => session()?.username ?? null

  /** Runs a server call; a 401 signs the user out. Returns the error message on failure. */
  async function call<T>(
    run: (token: string | null) => Promise<T>,
  ): Promise<{ ok: T } | { error: string }> {
    const current = session()
    if (!current) return { error: 'Sign in first.' }
    try {
      return { ok: await run(current.token) }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) deps.sessionRejected()
      return { error: message(error) }
    }
  }

  async function openSummary(doc: DocumentSummary, seed?: SharedFile): Promise<void> {
    deps.revealSource()
    await deps.documents.openRemote(doc.id, doc.title, doc.role, seed)
  }

  return {
    async refresh(): Promise<void> {
      if (!session()) {
        if (model.getState().state.tag !== 'hidden') go({ tag: 'hidden' })
        return
      }
      if (model.getState().state.tag === 'loading') return
      const user = username()!
      const known = docsNow()
      go({ tag: 'loading', docs: known.length > 0 ? known : repository.cachedList(user) })
      const result = await call((t) => repository.list(t))
      // Signed out meanwhile, or in as someone else (whose own refresh is under way).
      if (model.getState().state.tag !== 'loading' || username() !== user) return
      if ('ok' in result) {
        const docs = [...result.ok].sort((a, b) => b.updatedAt - a.updatedAt)
        repository.cacheList(user, docs)
        go({ tag: 'ready', docs })
      } else go({ tag: 'failed', docs: docsNow(), reason: result.error })
    },

    open: openSummary,

    /** Creates an empty shared document and opens it. Returns an error message, or null. */
    async create(title: string): Promise<string | null> {
      const name = title.trim()
      if (!name) return 'Give the document a title.'
      const result = await call((t) => repository.create(t, name))
      if ('error' in result) return result.error
      await openSummary(result.ok)
      void this.refresh()
      return null
    },

    /** Copies the open local file to the server as a new shared document, and switches to it. */
    async publish(): Promise<string | null> {
      const document = deps.document.getState().state
      const text = deps.documents.text()
      if (document.tag !== 'local' || text === null) return 'Open a local file to share it.'
      // Shared documents are Markdown, unless they say that they were made of another file.
      const name = document.kind === 'markdown' ? null : document.title
      const title = name ?? document.title.replace(/\.(md|markdown|mdown|mkd)$/i, '')
      const result = await call((t) => repository.create(t, title))
      if ('error' in result) return result.error
      await openSummary(result.ok, { text, name })
      void this.refresh()
      return null
    },

    /**
     * Gives `username` a role on the open shared document, hands it over (`owner`), or takes
     * their access away (`none`). Returns an error message, or null.
     */
    async invite(username: string, role: MemberRequest['role'] | 'none'): Promise<string | null> {
      const document = deps.document.getState().state
      if (!isRemoteOpen(document)) return 'Open a shared document first.'
      if (document.role !== 'owner') return 'Only the owner can share this document.'
      const name = username.trim()
      if (!name) return 'Enter a username.'
      const docId = document.ref.docId
      const result = await call((t) =>
        role === 'none'
          ? repository.removeMember(t, docId, name)
          : repository.addMember(t, docId, { username: name, role }),
      )
      if ('error' in result) return result.error
      // Handed over: the list shows the new owner (the open document learns it on reconnecting).
      if (role === 'owner') void this.refresh()
      return null
    },

    /** Opens the document, so its owner sees what they are about to delete, and asks to confirm. */
    async askToDelete(doc: DocumentSummary): Promise<void> {
      await openSummary(doc)
      deps.openDialog('delete-shared')
    },

    /**
     * Moves the open shared document to the server's trash, once `confirmation` repeats its
     * title. Everyone loses it at once; the owner can restore it for `TRASH_DAYS`.
     */
    async remove(confirmation: string): Promise<string | null> {
      const document = deps.document.getState().state
      if (!isRemoteOpen(document)) return 'Open a shared document first.'
      if (confirmation.trim() !== document.title.trim()) return 'Type the title exactly as shown.'
      const docId = document.ref.docId
      const result = await call((t) => repository.trash(t, docId))
      if ('error' in result) return result.error
      await deps.documents.closeDocument(document.ref)
      void this.refresh()
      return null
    },

    async openTrash(): Promise<void> {
      deps.openDialog('trash')
      await this.loadTrash()
    },

    async loadTrash(): Promise<void> {
      if (deps.trash.getState().state.tag === 'loading') return
      deps.trash.getState().go({ tag: 'loading' })
      const result = await call((t) => repository.listTrash(t))
      deps.trash
        .getState()
        .go(
          'ok' in result
            ? { tag: 'ready', docs: result.ok }
            : { tag: 'failed', reason: result.error },
        )
    },

    /** Brings a document back from the trash, with its members and content. */
    async restore(docId: string): Promise<string | null> {
      const result = await call((t) => repository.restore(t, docId))
      if ('error' in result) return result.error
      void this.loadTrash()
      void this.refresh()
      return null
    },

    /** Follows the account: load the list on sign-in; hide it and close shared docs on sign-out. */
    listen(): () => void {
      return deps.account.subscribe((next, previous) => {
        if (next.state.tag === previous.state.tag) return
        if (next.state.tag === 'signedIn') void this.refresh()
        if (next.state.tag === 'signedOut') {
          if (model.getState().state.tag !== 'hidden') go({ tag: 'hidden' })
          void deps.documents.closeShared()
        }
      })
    },
  }
}

export const sharedDocsIntents = createSharedDocsIntents({
  model: useSharedDocs,
  trash: useTrash,
  repository: sharedDocsRepository,
  account: useAccount,
  document: useDocument,
  documents: documentIntents,
  sessionRejected: () => void accountIntents.sessionRejected(),
  revealSource: () => workbenchIntents.reveal('source'),
  openDialog: (kind) => workbenchIntents.openDialog(kind),
})
