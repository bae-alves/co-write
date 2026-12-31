/**
 * The desktop ⇄ Ktor contract: REST bodies and WebSocket close codes.
 * Mirrors the `@Serializable` types in `apps/server`; `contract.json` and its tests on both ends
 * keep them in sync.
 */

import { z } from 'zod'

export type Role = 'owner' | 'editor' | 'viewer'

/** Register or sign in: a username, plus a login challenge signed with the account's key. */
export interface AuthRequest {
  readonly username: string
  /** Ed25519, SPKI PEM. */
  readonly publicKey: string
  readonly nonce: string
  readonly origin: string
  /** Base64 signature over `co-write-login\n<origin>\n<nonce>`. */
  readonly signature: string
}

export interface ChallengeResponse {
  readonly nonce: string
}

/** One of the signed-in account's public keys. */
export interface AccountKey {
  readonly id: number
  readonly fingerprint: string
  /** Epoch milliseconds. */
  readonly createdAt: number
}

export interface AddKeyRequest {
  readonly publicKey: string
}

export interface AuthResponse {
  readonly username: string
  readonly token: string
}

/** `GET /api/instance`: how people sign in on this server. Unknown keys are dropped. */
export const InstanceInfoSchema = z.object({
  /** `none`: no accounts, everyone edits everything (`AUTH=none`). */
  auth: z.enum(['none', 'accounts']),
  /** OAuth providers offered for sign-in: `github` or `oidc`, and the name for the button. */
  oauth: z.array(z.object({ id: z.string(), name: z.string() })).readonly(),
})
export type InstanceInfo = z.infer<typeof InstanceInfoSchema>

/** `POST /api/oauth/token`; with a session, links the identity to that account instead. */
export interface OAuthTokenRequest {
  readonly code: string
  readonly codeVerifier: string
}

/** An OAuth sign-in linked to the signed-in account. */
export interface LinkedIdentity {
  readonly id: number
  readonly provider: string
  /** The name the provider knows the user by. */
  readonly name: string
  /** Epoch milliseconds. */
  readonly createdAt: number
}

export interface DocumentSummary {
  readonly id: string
  readonly title: string
  /** Absent on servers without accounts, where nobody owns a document. */
  readonly owner?: string
  readonly role: Role
  /** Epoch milliseconds. */
  readonly updatedAt: number
  /** Epoch milliseconds; only on documents in the trash. */
  readonly deletedAt?: number
}

/** How long a deleted shared document stays restorable. Mirrors `TRASH_DAYS` on the server. */
export const TRASH_DAYS = 30

export interface CreateDocumentRequest {
  readonly title: string
}

/** Adds a member or changes their role. `owner` hands the document over: the caller becomes an editor. */
export interface MemberRequest {
  readonly username: string
  readonly role: Role
}

export interface ErrorResponse {
  readonly error: string
}

/**
 * Close codes of the collaboration socket. 4400–4499 are for reasons a reconnect cannot fix;
 * `roleChanged` asks the client to reconnect, and so to pick up its new role.
 */
export const CollabCloseCode = {
  roleChanged: 4000,
  unauthenticated: 4401,
  forbidden: 4403,
  notFound: 4404,
} as const

/** Document rooms live at `${COLLAB_PATH}/{docId}?ticket=…`, with a ticket from `/api/ws-ticket`. */
export const COLLAB_PATH = '/ws/docs'

/** `POST /api/ws-ticket`: a single-use ticket for one document's socket, valid for 30 s. */
export interface WsTicketRequest {
  readonly documentId: string
}

export interface WsTicketResponse {
  readonly ticket: string
  /** The caller's role right now: it may have changed since the document list was fetched. */
  readonly role: Role
}
