import type {
  AccountKey,
  AuthRequest,
  AuthResponse,
  ChallengeResponse,
  Credentials,
  KeyInfo,
  LinkedIdentity,
  OAuthCode,
  OAuthTokenRequest,
  SignedLogin,
} from '@co-write/shared'
import { apiRequest, desktopApi, requireApi } from '@/server/repository'

export interface AccountRepository {
  /** A fresh single-use nonce to sign. */
  challenge(): Promise<string>
  register(request: AuthRequest): Promise<AuthResponse>
  login(request: AuthRequest): Promise<AuthResponse>
  logout(token: string): Promise<void>
  /** Checks a stored token is still accepted; resolves to the username it belongs to. */
  whoAmI(token: string): Promise<string>
  loadCredentials(): Promise<Credentials | null>
  storeCredentials(credentials: Credentials): Promise<void>
  clearCredentials(): Promise<void>
  /** The display name for servers without accounts, kept on this machine. */
  loadName(): string | null
  storeName(name: string | null): void
  /** This machine's key, kept by main; the renderer only ever sees its public half. */
  keyInfo(): Promise<KeyInfo | null>
  generateKey(): Promise<KeyInfo>
  /** Null when the user cancelled the file dialog. */
  importKey(): Promise<KeyInfo | null>
  /** False when the user cancelled the file dialog. */
  exportKey(): Promise<boolean>
  signLogin(nonce: string): Promise<SignedLogin>
  /** The signed-in account's public keys. */
  listKeys(token: string): Promise<AccountKey[]>
  addKey(token: string, publicKey: string): Promise<AccountKey>
  removeKey(token: string, id: number): Promise<void>
  /** Signs in with a provider in the browser; resolves with the code it brought back. */
  oauthSignIn(provider: string): Promise<OAuthCode>
  /** Redeems an OAuth code. With a token, links the identity to that account instead. */
  redeem(code: OAuthCode, token: string | null): Promise<AuthResponse>
  listIdentities(token: string): Promise<LinkedIdentity[]>
  /** Deletes the account and the documents it owns. */
  deleteAccount(token: string): Promise<void>
  unlink(token: string, id: number): Promise<void>
}

const NAME_KEY = 'co-write.display-name'
const keysApi = () => requireApi('Keys need the desktop app')

export function createAccountRepository(): AccountRepository {
  const api = desktopApi
  return {
    challenge: async () =>
      (await apiRequest<ChallengeResponse>('/api/auth/challenge', { method: 'POST' })).nonce,
    register: (body) => apiRequest('/api/auth/register', { method: 'POST', body }),
    login: (body) => apiRequest('/api/auth/login', { method: 'POST', body }),
    logout: (token) => apiRequest('/api/auth/logout', { method: 'POST', token }),
    whoAmI: async (token) =>
      (await apiRequest<{ username: string }>('/api/auth/me', { token })).username,
    loadCredentials: async () => (await api()?.loadCredentials()) ?? null,
    storeCredentials: async (credentials) => api()?.storeCredentials(credentials),
    clearCredentials: async () => api()?.clearCredentials(),
    loadName: () => {
      try {
        return localStorage.getItem(NAME_KEY)
      } catch {
        return null
      }
    },
    storeName: (name) => {
      try {
        if (name === null) localStorage.removeItem(NAME_KEY)
        else localStorage.setItem(NAME_KEY, name)
      } catch {
        // Only costs picking the name again next time.
      }
    },
    keyInfo: async () => (await api()?.keyInfo()) ?? null,
    generateKey: () => keysApi().generateKey(),
    importKey: () => keysApi().importKey(),
    exportKey: () => keysApi().exportKey(),
    signLogin: (nonce) => keysApi().signLogin(nonce),
    listKeys: (token) => apiRequest('/api/me/keys', { token }),
    addKey: (token, publicKey) =>
      apiRequest('/api/me/keys', { method: 'POST', token, body: { publicKey } }),
    removeKey: (token, id) => apiRequest(`/api/me/keys/${id}`, { method: 'DELETE', token }),
    oauthSignIn: (provider) => keysApi().oauthSignIn(provider),
    redeem: ({ code, verifier }, token) =>
      apiRequest('/api/oauth/token', {
        method: 'POST',
        token,
        body: { code, codeVerifier: verifier } satisfies OAuthTokenRequest,
      }),
    listIdentities: (token) => apiRequest('/api/me/identities', { token }),
    unlink: (token, id) => apiRequest(`/api/me/identities/${id}`, { method: 'DELETE', token }),
    deleteAccount: (token) => apiRequest('/api/me', { method: 'DELETE', token }),
  }
}

export const accountRepository = createAccountRepository()
