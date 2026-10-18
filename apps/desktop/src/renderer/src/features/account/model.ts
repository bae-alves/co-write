import type { AccountKey, KeyInfo, LinkedIdentity } from '@co-write/shared'
import { createDfaModel } from '@/kit/dfa'

export type Account =
  | { readonly tag: 'restoring' }
  | { readonly tag: 'signedOut'; readonly error: string | null }
  | { readonly tag: 'signingIn'; readonly username: string }
  /** `token` is null on servers without accounts, where `username` is a display name. */
  | { readonly tag: 'signedIn'; readonly username: string; readonly token: string | null }

/**
 *   restoring ─► signedIn ◄──┐ ⟲ (new display name)
 *       │         ▲  │       │
 *       └─► signedOut ◄──────┤
 *              │  ▲          │
 *              ▼  │          │
 *            signingIn ──────┘
 */
export const useAccount = createDfaModel<Account>(
  { tag: 'restoring' },
  {
    restoring: ['signedIn', 'signedOut'],
    signedOut: ['signingIn', 'signedOut', 'signedIn'],
    signingIn: ['signedIn', 'signedOut'],
    signedIn: ['signedOut', 'signedIn'],
  },
)

export interface KnownSignInMethods {
  /** This machine's key; null until one is generated or imported. */
  readonly local: KeyInfo | null
  /** The signed-in account's keys; null when signed out or not fetched. */
  readonly keys: readonly AccountKey[] | null
  /** The signed-in account's OAuth identities; null when signed out or not fetched. */
  readonly identities: readonly LinkedIdentity[] | null
}

export type SignInMethods =
  { readonly tag: 'unknown' } | ({ readonly tag: 'known' } & KnownSignInMethods)

/**
 * What signs people in: this machine's key, and the signed-in account's keys and OAuth identities.
 *
 *   unknown ─► known ⟲
 */
export const useSignInMethods = createDfaModel<SignInMethods>(
  { tag: 'unknown' },
  { unknown: ['known'], known: ['known'] },
)
