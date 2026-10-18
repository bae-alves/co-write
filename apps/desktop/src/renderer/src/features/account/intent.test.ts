import type { InstanceInfo } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/server/repository'
import { createAccountIntents } from './intent'
import { useAccount, useSignInMethods } from './model'
import type { AccountRepository } from './repository'

const KEY = { publicKey: 'PEM', fingerprint: 'SHA256:abc' }
const PROOF = { publicKey: 'PEM', origin: 'https://w.example', signature: 'sig' }

function fakeRepository(overrides: Partial<AccountRepository> = {}): AccountRepository {
  return {
    challenge: vi.fn(async () => 'nonce'),
    keyInfo: vi.fn(async () => KEY),
    generateKey: vi.fn(async () => KEY),
    importKey: vi.fn(async () => KEY),
    exportKey: vi.fn(async () => true),
    signLogin: vi.fn(async () => PROOF),
    listKeys: vi.fn(async () => [{ id: 1, fingerprint: 'SHA256:abc', createdAt: 0 }]),
    addKey: vi.fn(async () => ({ id: 2, fingerprint: 'SHA256:def', createdAt: 0 })),
    removeKey: vi.fn(async () => {}),
    oauthSignIn: vi.fn(async () => ({ code: 'one-time', verifier: 'v' })),
    redeem: vi.fn(async () => ({ username: 'ana', token: 'oauth-tok' })),
    listIdentities: vi.fn(async () => [{ id: 7, provider: 'github', name: 'Ana', createdAt: 0 }]),
    unlink: vi.fn(async () => {}),
    deleteAccount: vi.fn(async () => {}),
    register: vi.fn(async ({ username }) => ({ username, token: 'new-token' })),
    login: vi.fn(async ({ username }) => ({ username, token: 'tok' })),
    logout: vi.fn(async () => {}),
    whoAmI: vi.fn(async () => 'ana'),
    loadCredentials: vi.fn(async () => null),
    storeCredentials: vi.fn(async () => {}),
    clearCredentials: vi.fn(async () => {}),
    loadName: vi.fn(() => null),
    storeName: vi.fn(),
    ...overrides,
  }
}

const state = () => useAccount.getState().state
const setup = (repository = fakeRepository(), instance: InstanceInfo | null = null) => ({
  repository,
  intents: createAccountIntents({
    model: useAccount,
    methods: useSignInMethods,
    repository,
    instance: () => instance,
  }),
})
const open: InstanceInfo = { auth: 'none', oauth: [] }

const keys = () => useSignInMethods.getState().state

beforeEach(() => {
  useAccount.setState(useAccount.getInitialState(), true)
  useSignInMethods.setState(useSignInMethods.getInitialState(), true)
})

describe('restore', () => {
  it('is signed out when nothing was saved', async () => {
    await setup().intents.restore()
    expect(state()).toEqual({ tag: 'signedOut', error: null })
  })

  it('signs in with a saved token the server still accepts', async () => {
    const { intents } = setup(
      fakeRepository({ loadCredentials: async () => ({ username: 'ana', token: 't' }) }),
    )
    await intents.restore()
    expect(state()).toEqual({ tag: 'signedIn', username: 'ana', token: 't' })
  })

  it('forgets a token the server rejects', async () => {
    const repository = fakeRepository({
      loadCredentials: async () => ({ username: 'ana', token: 't' }),
      whoAmI: async () => {
        throw new ApiError(401, 'Unauthorized')
      },
    })
    await setup(repository).intents.restore()
    expect(state().tag).toBe('signedOut')
    expect(repository.clearCredentials).toHaveBeenCalled()
  })

  it('keeps the saved session while the server is unreachable', async () => {
    const { intents } = setup(
      fakeRepository({
        loadCredentials: async () => ({ username: 'ana', token: 't' }),
        whoAmI: async () => {
          throw new ApiError(0, 'Server unreachable')
        },
      }),
    )
    await intents.restore()
    expect(state()).toEqual({ tag: 'signedIn', username: 'ana', token: 't' })
  })
})

describe('signIn / signOut', () => {
  beforeEach(() => useAccount.getState().go({ tag: 'signedOut', error: null }))

  it("signs a fresh challenge with this machine's key, and trims the username", async () => {
    const { intents, repository } = setup()
    expect(await intents.signIn('login', '  ana ')).toBeNull()
    expect(repository.signLogin).toHaveBeenCalledWith('nonce')
    expect(repository.login).toHaveBeenCalledWith({ username: 'ana', nonce: 'nonce', ...PROOF })
    expect(repository.storeCredentials).toHaveBeenCalledWith({ username: 'ana', token: 'tok' })
    expect(state()).toEqual({ tag: 'signedIn', username: 'ana', token: 'tok' })
    await vi.waitFor(() => expect(keys()).toMatchObject({ keys: [{ id: 1 }] }))
  })

  it('registers, making this machine a key first if it has none', async () => {
    const { intents, repository } = setup(fakeRepository({ keyInfo: vi.fn(async () => null) }))
    await intents.signIn('register', 'bo')
    expect(repository.generateKey).toHaveBeenCalled()
    expect(repository.register).toHaveBeenCalled()
    expect(state()).toMatchObject({ tag: 'signedIn', token: 'new-token' })
  })

  it('never makes a key just to sign in', async () => {
    const { intents, repository } = setup(fakeRepository({ keyInfo: vi.fn(async () => null) }))
    expect(await intents.signIn('login', 'ana')).toMatch(/no key yet/)
    expect(repository.generateKey).not.toHaveBeenCalled()
    expect(repository.challenge).not.toHaveBeenCalled()
  })

  it('shows the server error', async () => {
    const { intents } = setup(
      fakeRepository({
        login: async () => {
          throw new ApiError(401, 'No account with that username uses this key.')
        },
      }),
    )
    expect(await intents.signIn('login', 'ana')).toBe(
      'No account with that username uses this key.',
    )
    expect(state()).toEqual({
      tag: 'signedOut',
      error: 'No account with that username uses this key.',
    })
  })

  it('refuses empty input without calling the server', async () => {
    const { intents, repository } = setup()
    await intents.signIn('login', ' ')
    expect(repository.challenge).not.toHaveBeenCalled()
    expect(state()).toMatchObject({ tag: 'signedOut', error: expect.any(String) })
  })

  it('signs out and forgets the session', async () => {
    const { intents, repository } = setup()
    await intents.signIn('login', 'ana')
    await intents.signOut()
    expect(state()).toEqual({ tag: 'signedOut', error: null })
    expect(repository.logout).toHaveBeenCalledWith('tok')
    expect(repository.clearCredentials).toHaveBeenCalled()
  })
})

describe('servers without accounts', () => {
  it('restores the display name, without asking the server', async () => {
    const repository = fakeRepository({ loadName: () => 'Ana' })
    await setup(repository, open).intents.restore()
    expect(state()).toEqual({ tag: 'signedIn', username: 'Ana', token: null })
    expect(repository.loadCredentials).not.toHaveBeenCalled()
  })

  it('asks for a name when none was picked', async () => {
    await setup(fakeRepository(), open).intents.restore()
    expect(state()).toEqual({ tag: 'signedOut', error: null })
  })

  it('takes a name, and a new one later', () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    const { intents, repository } = setup(fakeRepository(), open)
    expect(intents.setName('  ')).toMatch(/characters/)
    expect(intents.setName(' Ana ')).toBeNull()
    expect(repository.storeName).toHaveBeenCalledWith('Ana')
    expect(intents.setName('Ana B')).toBeNull()
    expect(state()).toEqual({ tag: 'signedIn', username: 'Ana B', token: null })
  })

  it('never renames a real account', async () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    const { intents } = setup()
    await intents.signIn('login', 'ana')
    expect(intents.setName('mallory')).not.toBeNull()
    expect(state()).toMatchObject({ username: 'ana', token: 'tok' })
  })

  it('forgets the name on sign-out, without calling the server', async () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    const { intents, repository } = setup(fakeRepository(), open)
    intents.setName('Ana')
    await intents.signOut()
    expect(state()).toEqual({ tag: 'signedOut', error: null })
    expect(repository.storeName).toHaveBeenLastCalledWith(null)
    expect(repository.logout).not.toHaveBeenCalled()
  })
})

describe('keys', () => {
  const signedIn = () =>
    useAccount.getState().go({ tag: 'signedIn', username: 'ana', token: 'tok' })

  it("loads this machine's key and, signed in, the account's", async () => {
    const { intents } = setup()
    await intents.loadSignInMethods()
    expect(keys()).toEqual({ tag: 'known', local: KEY, keys: null, identities: null })
    useAccount.getState().go({ tag: 'signedOut', error: null })
    signedIn()
    await intents.loadSignInMethods()
    expect(keys()).toMatchObject({ keys: [{ id: 1 }], identities: [{ id: 7 }] })
  })

  it('imports a key, and ignores a cancelled import', async () => {
    const other = { publicKey: 'PEM2', fingerprint: 'SHA256:xyz' }
    const importKey = vi.fn<AccountRepository['importKey']>(async () => other)
    const { intents } = setup(fakeRepository({ importKey }))
    expect(await intents.importKey()).toBeNull()
    expect(keys()).toMatchObject({ local: other })
    importKey.mockResolvedValueOnce(null)
    expect(await intents.importKey()).toBeNull()
    expect(keys()).toMatchObject({ local: other })
  })

  it('adds and removes account keys, refreshing the list', async () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    signedIn()
    const { intents, repository } = setup()
    expect(await intents.addKey('  ')).toMatch(/Paste/)
    expect(await intents.addKey(' PEM2 ')).toBeNull()
    expect(repository.addKey).toHaveBeenCalledWith('tok', 'PEM2')
    expect(await intents.removeKey(2)).toBeNull()
    expect(repository.removeKey).toHaveBeenCalledWith('tok', 2)
    expect(repository.listKeys).toHaveBeenCalledTimes(2)
  })

  it('reports why a key action failed', async () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    signedIn()
    const { intents } = setup(
      fakeRepository({
        removeKey: async () => {
          throw new ApiError(409, "This is your account's last way to sign in.")
        },
      }),
    )
    expect(await intents.removeKey(1)).toMatch(/last way/)
    expect(state().tag).toBe('signedIn')
  })
})

describe('OAuth', () => {
  it('signs in through the browser and keeps the session', async () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    const { intents, repository } = setup()
    expect(await intents.signInWith('github')).toBeNull()
    expect(repository.oauthSignIn).toHaveBeenCalledWith('github')
    expect(repository.redeem).toHaveBeenCalledWith({ code: 'one-time', verifier: 'v' }, null)
    expect(repository.storeCredentials).toHaveBeenCalledWith({
      username: 'ana',
      token: 'oauth-tok',
    })
    expect(state()).toEqual({ tag: 'signedIn', username: 'ana', token: 'oauth-tok' })
  })

  it('signed in, links the identity and keeps the same session', async () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    useAccount.getState().go({ tag: 'signedIn', username: 'ana', token: 'tok' })
    const { intents, repository } = setup()
    expect(await intents.signInWith('github')).toBeNull()
    expect(repository.redeem).toHaveBeenCalledWith({ code: 'one-time', verifier: 'v' }, 'tok')
    expect(state()).toEqual({ tag: 'signedIn', username: 'ana', token: 'tok' })
    expect(keys()).toMatchObject({ identities: [{ id: 7 }] })
  })

  it('reports a sign-in the browser gave up on', async () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    const { intents } = setup(
      fakeRepository({
        oauthSignIn: async () => {
          throw new Error('Sign-in failed: access_denied')
        },
      }),
    )
    expect(await intents.signInWith('github')).toMatch(/access_denied/)
    expect(state()).toMatchObject({
      tag: 'signedOut',
      error: expect.stringMatching(/access_denied/),
    })
  })

  it('unlinks an identity', async () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    useAccount.getState().go({ tag: 'signedIn', username: 'ana', token: 'tok' })
    const { intents, repository } = setup()
    expect(await intents.unlink(7)).toBeNull()
    expect(repository.unlink).toHaveBeenCalledWith('tok', 7)
  })
})

describe('deleteAccount', () => {
  it('deletes on the server, then signs out and forgets the session', async () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    useAccount.getState().go({ tag: 'signedIn', username: 'ana', token: 'tok' })
    const { intents, repository } = setup()
    expect(await intents.deleteAccount()).toBeNull()
    expect(repository.deleteAccount).toHaveBeenCalledWith('tok')
    expect(repository.clearCredentials).toHaveBeenCalled()
    expect(state()).toEqual({ tag: 'signedOut', error: null })
  })

  it('stays signed in when the server refuses', async () => {
    useAccount.getState().go({ tag: 'signedOut', error: null })
    useAccount.getState().go({ tag: 'signedIn', username: 'ana', token: 'tok' })
    const { intents } = setup(
      fakeRepository({
        deleteAccount: async () => {
          throw new ApiError(0, 'Server unreachable')
        },
      }),
    )
    expect(await intents.deleteAccount()).toBe('Server unreachable')
    expect(state().tag).toBe('signedIn')
  })
})
