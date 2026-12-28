import type { DocumentSummary, MemberRequest } from '@co-write/shared'
import { apiRequest, serverUrl } from '@/server/repository'

/** `token` is null on servers without accounts. */
export interface SharedDocsRepository {
  list(token: string | null): Promise<DocumentSummary[]>
  /** The last list fetched for `username` on this server, so shared documents stay reachable offline. */
  cachedList(username: string): DocumentSummary[]
  cacheList(username: string, docs: readonly DocumentSummary[]): void
  create(token: string | null, title: string): Promise<DocumentSummary>
  addMember(token: string | null, docId: string, member: MemberRequest): Promise<void>
  removeMember(token: string | null, docId: string, username: string): Promise<void>
  /** Moves the document to the server's trash. */
  trash(token: string | null, docId: string): Promise<void>
  listTrash(token: string | null): Promise<DocumentSummary[]>
  restore(token: string | null, docId: string): Promise<void>
}

const cacheKey = (username: string) => `co-write.shared-docs.${serverUrl()}.${username}`

export const sharedDocsRepository: SharedDocsRepository = {
  list: (token) => apiRequest('/api/docs', { token }),
  cachedList(username) {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(cacheKey(username)) ?? '[]')
      return Array.isArray(value) ? (value as DocumentSummary[]) : []
    } catch {
      return []
    }
  },
  cacheList(username, docs) {
    try {
      localStorage.setItem(cacheKey(username), JSON.stringify(docs))
    } catch {
      // A cache; losing it only matters offline.
    }
  },
  create: (token, title) => apiRequest('/api/docs', { method: 'POST', token, body: { title } }),
  addMember: (token, docId, member) =>
    apiRequest(`/api/docs/${encodeURIComponent(docId)}/members`, {
      method: 'PUT',
      token,
      body: member,
    }),
  removeMember: (token, docId, username) =>
    apiRequest(`/api/docs/${encodeURIComponent(docId)}/members/${encodeURIComponent(username)}`, {
      method: 'DELETE',
      token,
    }),
  trash: (token, docId) =>
    apiRequest(`/api/docs/${encodeURIComponent(docId)}`, { method: 'DELETE', token }),
  listTrash: (token) => apiRequest('/api/docs/trash', { token }),
  restore: (token, docId) =>
    apiRequest(`/api/docs/${encodeURIComponent(docId)}/restore`, { method: 'POST', token }),
}
