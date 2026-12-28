import type { InstanceInfo } from '@co-write/shared'
import { createDfaModel } from '@/kit/dfa'

/** `instance` is the last answer from `/api/instance`, kept across restarts; null if never seen. */
export type ServerStatus =
  | { readonly tag: 'loading' }
  | { readonly tag: 'none' }
  | { readonly tag: 'checking'; readonly url: string; readonly instance: InstanceInfo | null }
  | {
      readonly tag: 'online'
      readonly url: string
      readonly instance: InstanceInfo
      readonly version: string
      readonly checkedAt: number
    }
  | {
      readonly tag: 'offline'
      readonly url: string
      readonly instance: InstanceInfo | null
      readonly reason: string
      readonly checkedAt: number
    }

/**
 * The server chosen in this app and whether it is up. Choosing another server reloads the page,
 * so `url` never changes within one model's life.
 *
 *   loading ─► none
 *      └────► checking ─► online ─┐
 *                ▲  └───► offline ┤
 *                └────────────────┘
 */
export const useServerStatus = createDfaModel<ServerStatus>(
  { tag: 'loading' },
  {
    loading: ['none', 'checking'],
    none: [],
    checking: ['online', 'offline'],
    online: ['checking'],
    offline: ['checking'],
  },
)

/** What the server says about signing in, as far as anyone knows. */
export const instanceOf = (status: ServerStatus): InstanceInfo | null =>
  'instance' in status ? status.instance : null
