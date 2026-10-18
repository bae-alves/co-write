import type { AuthResponse, InstanceInfo } from '@co-write/shared'
import { instanceOf, useServerStatus } from '@/features/server-status/model'
import { ApiError } from '@/server/repository'
import { useAccount, useSignInMethods, type Account, type KnownSignInMethods } from './model'
import { accountRepository, type AccountRepository } from './repository'

export interface AccountDeps {
  readonly model: typeof useAccount
  readonly methods: typeof useSignInMethods
  readonly repository: AccountRepository
  /** How the chosen server signs people in, as far as is known (null: no server, or never reached). */
  readonly instance: () => InstanceInfo | null
}

const MAX_NAME = 32

const message = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong'

export function createAccountIntents({ model, methods, repository, instance }: AccountDeps) {
  const go = (next: Account) => model.getState().go(next)
  const token = (): string | null => {
    const state = model.getState().state
    return state.tag === 'signedIn' ? state.token : null
  }
  const setMethods = (change: Partial<KnownSignInMethods>) => {
    const now = methods.getState().state
    const known = now.tag === 'known' ? now : { local: null, keys: null, identities: null }
    methods.getState().go({ ...known, ...change, tag: 'known' })
  }
  const signedOutMethods = { keys: null, identities: null }
  /** Runs a key action; returns its error message, or null. */
  const attempt = async (run: () => Promise<unknown>): Promise<string | null> => {
    try {
      await run()
      return null
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) void intents.sessionRejected()
      return message(error)
    }
  }
  /** Runs an account action with the session token. Returns its error message, or null. */
  const withToken = (run: (token: string) => Promise<unknown>): Promise<string | null> => {
    const current = token()
    return current ? attempt(() => run(current)) : Promise.resolve('Sign in first.')
  }
  /** Signs in with the session `getSession` brings back. Returns why it failed, or null. */
  const signInVia = async (
    username: string,
    getSession: () => Promise<AuthResponse>,
  ): Promise<string | null> => {
    go({ tag: 'signingIn', username })
    try {
      const session = await getSession()
      await repository.storeCredentials(session).catch(() => {})
      go({ tag: 'signedIn', username: session.username, token: session.token })
      void intents.loadSignInMethods()
      return null
    } catch (error) {
      go({ tag: 'signedOut', error: message(error) })
      return message(error)
    }
  }

  const intents = {
    /** Picks up the session saved by the last run. Offline, the saved session is trusted as is. */
    async restore(): Promise<void> {
      if (model.getState().state.tag !== 'restoring') return
      if (instance()?.auth === 'none') {
        const username = repository.loadName()
        return go(
          username ? { tag: 'signedIn', username, token: null } : { tag: 'signedOut', error: null },
        )
      }
      const saved = await repository.loadCredentials().catch(() => null)
      if (!saved) return go({ tag: 'signedOut', error: null })
      try {
        const username = await repository.whoAmI(saved.token)
        go({ tag: 'signedIn', username, token: saved.token })
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          await repository.clearCredentials().catch(() => {})
          go({ tag: 'signedOut', error: 'Your session expired. Sign in again.' })
        } else {
          go({ tag: 'signedIn', username: saved.username, token: saved.token })
        }
      }
    },

    /**
     * Signs in (or registers) with this machine's key: the server sends a nonce, main signs it.
     * Registering makes the key first if this machine has none. Returns why it failed, or null.
     */
    async signIn(mode: 'login' | 'register', username: string): Promise<string | null> {
      if (!model.getState().can('signingIn')) return 'Already signing in.'
      const name = username.trim()
      if (!name) {
        const error = 'Enter a username.'
        go({ tag: 'signedOut', error })
        return error
      }
      return signInVia(name, async () => {
        let key = await repository.keyInfo()
        if (!key) {
          if (mode === 'login') {
            throw new Error('This machine has no key yet. Import yours, or create an account.')
          }
          key = await repository.generateKey()
          setMethods({ local: key })
        }
        const nonce = await repository.challenge()
        const proof = await repository.signLogin(nonce)
        const request = { username: name, nonce, ...proof }
        return mode === 'register' ? repository.register(request) : repository.login(request)
      })
    },

    /** Servers without accounts: the name others see on your cursor. Returns an error, or null. */
    setName(name: string): string | null {
      const state = model.getState().state
      if (state.tag !== 'signedOut' && !(state.tag === 'signedIn' && state.token === null)) {
        return 'Sign out first.'
      }
      const username = name.trim()
      if (!username || username.length > MAX_NAME) return `Names are 1–${MAX_NAME} characters.`
      repository.storeName(username)
      go({ tag: 'signedIn', username, token: null })
      return null
    },

    async signOut(): Promise<void> {
      const state = model.getState().state
      if (state.tag !== 'signedIn') return
      go({ tag: 'signedOut', error: null })
      setMethods(signedOutMethods)
      if (state.token === null) return repository.storeName(null)
      await Promise.allSettled([repository.logout(state.token), repository.clearCredentials()])
    },

    /** The server refused the token (another feature saw a 401). */
    async sessionRejected(): Promise<void> {
      const state = model.getState().state
      if (state.tag !== 'signedIn' || state.token === null) return
      go({ tag: 'signedOut', error: 'Your session expired. Sign in again.' })
      setMethods(signedOutMethods)
      await repository.clearCredentials().catch(() => {})
    },

    /** This machine's key and, when signed in, the account's keys and identities. */
    async loadSignInMethods(): Promise<void> {
      const current = token()
      const [local, keys, identities] = await Promise.all([
        repository.keyInfo().catch(() => null),
        current ? repository.listKeys(current).catch(() => null) : null,
        current ? repository.listIdentities(current).catch(() => null) : null,
      ])
      setMethods({ local, keys, identities })
    },

    /**
     * Signs in with an OAuth provider in the browser; signed in already, links it to the account
     * instead. Returns why it failed, or null.
     */
    async signInWith(provider: string): Promise<string | null> {
      const linking = token()
      if (linking) {
        return attempt(async () => {
          await repository.redeem(await repository.oauthSignIn(provider), linking)
          setMethods({ identities: await repository.listIdentities(linking) })
        })
      }
      if (!model.getState().can('signingIn')) return 'Already signing in.'
      return signInVia('', async () =>
        repository.redeem(await repository.oauthSignIn(provider), null),
      )
    },

    /**
     * Deletes the account on the server, with its keys, sign-ins and the documents it owns, and
     * signs out here. This machine's key stays (it may sign in elsewhere). Returns an error, or null.
     */
    async deleteAccount(): Promise<string | null> {
      const error = await withToken((current) => repository.deleteAccount(current))
      if (error) return error
      go({ tag: 'signedOut', error: null })
      setMethods(signedOutMethods)
      await repository.clearCredentials().catch(() => {})
      return null
    },

    /** Stops an OAuth identity from signing in to the account; the sessions it started end. */
    unlink(id: number): Promise<string | null> {
      return withToken(async (current) => {
        await repository.unlink(current, id)
        setMethods({ identities: await repository.listIdentities(current) })
      })
    },

    /** Replaces this machine's key with one from a file. Returns an error message, or null. */
    importKey(): Promise<string | null> {
      return attempt(async () => {
        const local = await repository.importKey()
        if (local) setMethods({ local })
      })
    },

    /** Saves this machine's private key to a file, to bring it to another machine. */
    exportKey(): Promise<string | null> {
      return attempt(() => repository.exportKey())
    },

    /** Lets another machine's key sign in to this account. */
    addKey(publicKey: string): Promise<string | null> {
      if (!publicKey.trim()) return Promise.resolve('Paste the public key of the other machine.')
      return withToken(async (current) => {
        await repository.addKey(current, publicKey.trim())
        setMethods({ keys: await repository.listKeys(current) })
      })
    },

    /** Removes a key; the sessions it signed in end. */
    removeKey(id: number): Promise<string | null> {
      return withToken(async (current) => {
        await repository.removeKey(current, id)
        setMethods({ keys: await repository.listKeys(current) })
      })
    },
  }
  return intents
}

export const accountIntents = createAccountIntents({
  model: useAccount,
  methods: useSignInMethods,
  repository: accountRepository,
  instance: () => instanceOf(useServerStatus.getState().state),
})
