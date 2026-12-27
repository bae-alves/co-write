import type { DocumentSummary } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAccount } from '@/features/account/model'
import { useDocument } from '@/features/document/model'
import { ApiError } from '@/server/repository'
import { createSharedDocsIntents } from './intent'
import { useSharedDocs, useTrash } from './model'
import type { SharedDocsRepository } from './repository'

const doc = (id: string, updatedAt: number, role: DocumentSummary['role'] = 'owner') => ({
  id,
  title: `Doc ${id}`,
  owner: 'ana',
  role,
  updatedAt,
})

function setup(overrides: Partial<SharedDocsRepository> = {}) {
  const repository: SharedDocsRepository = {
    list: vi.fn(async () => [doc('a', 1), doc('b', 2)]),
    create: vi.fn(async (_t, title) => ({ ...doc('new', 3), title })),
    addMember: vi.fn(async () => {}),
    removeMember: vi.fn(async () => {}),
    trash: vi.fn(async () => {}),
    listTrash: vi.fn(async () => [{ ...doc('old', 1), deletedAt: 5 }]),
    restore: vi.fn(async () => {}),
    cachedList: vi.fn(() => []),
    cacheList: vi.fn(),
    ...overrides,
  }
  const documents = {
    openRemote: vi.fn(async () => {}),
    text: vi.fn(() => '# local text'),
    closeDocument: vi.fn(async () => true),
    closeShared: vi.fn(async () => {}),
  }
  const sessionRejected = vi.fn()
  const openDialog = vi.fn()
  const intents = createSharedDocsIntents({
    model: useSharedDocs,
    trash: useTrash,
    repository,
    account: useAccount,
    document: useDocument,
    documents,
    sessionRejected,
    revealSource: () => {},
    openDialog,
  })
  return { intents, repository, documents, sessionRejected, openDialog }
}

const state = () => useSharedDocs.getState().state
const signIn = () => {
  useAccount.getState().go({ tag: 'signedOut', error: null })
  useAccount.getState().go({ tag: 'signingIn', username: 'ana' })
  useAccount.getState().go({ tag: 'signedIn', username: 'ana', token: 'tok' })
}

beforeEach(() => {
  useSharedDocs.setState(useSharedDocs.getInitialState(), true)
  useTrash.setState(useTrash.getInitialState(), true)
  useAccount.setState(useAccount.getInitialState(), true)
  useDocument.setState(useDocument.getInitialState(), true)
})

describe('shared docs', () => {
  it('stays hidden while signed out', async () => {
    const { intents, repository } = setup()
    await intents.refresh()
    expect(state()).toEqual({ tag: 'hidden' })
    expect(repository.list).not.toHaveBeenCalled()
  })

  it('lists documents, most recently updated first', async () => {
    signIn()
    const { intents, repository } = setup()
    await intents.refresh()
    expect(repository.list).toHaveBeenCalledWith('tok')
    expect(state()).toMatchObject({ tag: 'ready', docs: [{ id: 'b' }, { id: 'a' }] })
  })

  it("never shows the previous user's list to the next one", async () => {
    signIn()
    const answer: Record<string, (docs: DocumentSummary[]) => void> = {}
    const { intents } = setup({
      list: vi.fn(
        (token: string) => new Promise<DocumentSummary[]>((resolve) => (answer[token] = resolve)),
      ),
    })
    const anas = intents.refresh()
    useAccount.getState().go({ tag: 'signedOut', error: null })
    useSharedDocs.getState().go({ tag: 'hidden' })
    useAccount.getState().go({ tag: 'signingIn', username: 'bo' })
    useAccount.getState().go({ tag: 'signedIn', username: 'bo', token: 'bo-tok' })
    const bos = intents.refresh()
    answer['tok']!([doc('secret', 1)])
    await anas
    answer['bo-tok']!([])
    await bos
    expect(state()).toEqual({ tag: 'ready', docs: [] })
  })

  it('keeps the last list when a refresh fails', async () => {
    signIn()
    const { intents, repository } = setup()
    await intents.refresh()
    vi.mocked(repository.list).mockRejectedValueOnce(new ApiError(0, 'Server unreachable'))
    await intents.refresh()
    expect(state()).toMatchObject({ tag: 'failed', reason: 'Server unreachable', docs: [{}, {}] })
  })

  it('falls back to the cached list when the server is unreachable', async () => {
    signIn()
    const { intents, repository } = setup({
      list: async () => {
        throw new ApiError(0, 'Server unreachable')
      },
      cachedList: vi.fn(() => [doc('cached', 1)]),
    })
    await intents.refresh()
    expect(repository.cachedList).toHaveBeenCalledWith('ana')
    expect(state()).toMatchObject({ tag: 'failed', docs: [{ id: 'cached' }] })
  })

  it('caches every list it fetches', async () => {
    signIn()
    const { intents, repository } = setup()
    await intents.refresh()
    expect(repository.cacheList).toHaveBeenCalledWith('ana', [doc('b', 2), doc('a', 1)])
  })

  it('signs out on a rejected token', async () => {
    signIn()
    const { intents, sessionRejected } = setup({
      list: async () => {
        throw new ApiError(401, 'Unauthorized')
      },
    })
    await intents.refresh()
    expect(sessionRejected).toHaveBeenCalled()
  })

  it('creates and opens a document', async () => {
    signIn()
    const { intents, documents } = setup()
    expect(await intents.create('  Plan ')).toBeNull()
    expect(documents.openRemote).toHaveBeenCalledWith('new', 'Plan', 'owner', undefined)
    expect(await intents.create(' ')).toBe('Give the document a title.')
  })

  it.each([
    ['plan.md', 'markdown', 'plan', null],
    ['main.py', 'text', 'main.py', 'main.py'],
    ['logo.svg', 'svg', 'logo.svg', 'logo.svg'],
    ['README', 'text', 'README', 'README'],
  ] as const)('publishes the open file %s with its content', async (file, kind, title, name) => {
    signIn()
    useDocument
      .getState()
      .go({ tag: 'loading', ref: { kind: 'local', path: `n/${file}` }, title: file })
    useDocument.getState().go({
      tag: 'local',
      session: 1,
      ref: { kind: 'local', path: `n/${file}` },
      title: file,
      kind,
      dirty: false,
      saving: false,
      diskChanged: false,
      error: null,
    })
    const { intents, repository, documents } = setup()
    expect(await intents.publish()).toBeNull()
    expect(repository.create).toHaveBeenCalledWith('tok', title)
    expect(documents.openRemote).toHaveBeenCalledWith('new', title, 'owner', {
      text: '# local text',
      name,
    })
  })

  it('invites collaborators only as owner of the open document', async () => {
    signIn()
    const { intents, repository } = setup()
    expect(await intents.invite('bo', 'editor')).toBe('Open a shared document first.')
    const ref = { kind: 'remote' as const, docId: 'd1' }
    useDocument.getState().go({ tag: 'loading', ref, title: 'D' })
    useDocument.getState().go({
      tag: 'connecting',
      kind: 'markdown',
      session: 1,
      ref,
      title: 'D',
      role: 'owner',
      peers: [],
    })
    expect(await intents.invite(' bo ', 'viewer')).toBeNull()
    expect(repository.addMember).toHaveBeenCalledWith('tok', 'd1', {
      username: 'bo',
      role: 'viewer',
    })
    expect(await intents.invite('bo', 'none')).toBeNull()
    expect(repository.removeMember).toHaveBeenCalledWith('tok', 'd1', 'bo')
    expect(await intents.invite('bo', 'owner')).toBeNull()
    expect(repository.addMember).toHaveBeenLastCalledWith('tok', 'd1', {
      username: 'bo',
      role: 'owner',
    })
    await vi.waitFor(() => expect(repository.list).toHaveBeenCalled())
  })

  it('opens a document before asking to delete it', async () => {
    signIn()
    const { intents, documents, openDialog } = setup()
    await intents.askToDelete(doc('a', 1))
    expect(documents.openRemote).toHaveBeenCalledWith('a', 'Doc a', 'owner', undefined)
    expect(openDialog).toHaveBeenCalledWith('delete-shared')
  })

  it('deletes the open document only once its title is typed, then closes it', async () => {
    signIn()
    const { intents, repository, documents } = setup()
    expect(await intents.remove('D')).toBe('Open a shared document first.')
    const ref = { kind: 'remote' as const, docId: 'd1' }
    useDocument.getState().go({ tag: 'loading', ref, title: 'Plan' })
    useDocument.getState().go({
      tag: 'connecting',
      kind: 'markdown',
      session: 1,
      ref,
      title: 'Plan',
      role: 'owner',
      peers: [],
    })
    expect(await intents.remove('plan')).toBe('Type the title exactly as shown.')
    expect(repository.trash).not.toHaveBeenCalled()

    expect(await intents.remove(' Plan ')).toBeNull()
    expect(repository.trash).toHaveBeenCalledWith('tok', 'd1')
    expect(documents.closeDocument).toHaveBeenCalledExactlyOnceWith(ref)
    await vi.waitFor(() => expect(repository.list).toHaveBeenCalled())
  })

  it('keeps the document open when the server refuses to delete it', async () => {
    signIn()
    const { intents, documents } = setup({
      trash: async () => {
        throw new ApiError(403, 'Only the owner can delete this document.')
      },
    })
    const ref = { kind: 'remote' as const, docId: 'd1' }
    useDocument.getState().go({ tag: 'loading', ref, title: 'Plan' })
    useDocument.getState().go({
      tag: 'connecting',
      kind: 'markdown',
      session: 1,
      ref,
      title: 'Plan',
      role: 'owner',
      peers: [],
    })
    expect(await intents.remove('Plan')).toBe('Only the owner can delete this document.')
    expect(documents.closeDocument).not.toHaveBeenCalled()
  })

  it('lists the trash and restores from it', async () => {
    signIn()
    const { intents, repository, openDialog } = setup()
    await intents.openTrash()
    expect(openDialog).toHaveBeenCalledWith('trash')
    expect(useTrash.getState().state).toMatchObject({ tag: 'ready', docs: [{ id: 'old' }] })

    expect(await intents.restore('old')).toBeNull()
    expect(repository.restore).toHaveBeenCalledWith('tok', 'old')
    await vi.waitFor(() => expect(repository.listTrash).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(repository.list).toHaveBeenCalled())

    vi.mocked(repository.listTrash).mockRejectedValueOnce(new ApiError(0, 'Server unreachable'))
    await intents.loadTrash()
    expect(useTrash.getState().state).toEqual({ tag: 'failed', reason: 'Server unreachable' })
  })

  it('follows sign-in and sign-out', async () => {
    const { intents, repository, documents } = setup()
    const stop = intents.listen()
    signIn()
    await vi.waitFor(() => expect(state().tag).toBe('ready'))
    expect(repository.list).toHaveBeenCalled()
    documents.closeShared.mockClear()
    useAccount.getState().go({ tag: 'signedOut', error: null })
    expect(state()).toEqual({ tag: 'hidden' })
    expect(documents.closeShared).toHaveBeenCalledOnce() // whether one is shown or not
    stop()
  })
})
