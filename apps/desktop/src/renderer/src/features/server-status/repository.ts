import { InstanceInfoSchema, type InstanceInfo } from '@co-write/shared'
import { z } from 'zod'
import { loadServer, requireApi } from '@/server/repository'

export interface ServerHealth {
  readonly version: string
}

export interface ServerStatusRepository {
  /** The server chosen in this app, or null. */
  load(): Promise<string | null>
  /** Stores another server; every window reloads to reach it. */
  choose(url: string): Promise<void>
  /** Resolves when the server is healthy; rejects with a readable message otherwise. */
  health(url: string): Promise<ServerHealth>
  instance(url: string): Promise<InstanceInfo>
  /** The last instance info seen for `url`, so the app knows how to sign in while offline. */
  cachedInstance(url: string): InstanceInfo | null
  cacheInstance(url: string, instance: InstanceInfo): void
}

const TIMEOUT_MS = 5_000
const HealthSchema = z.object({ version: z.string() })
const cacheKey = (url: string) => `co-write.instance.${url}`

async function getJson(url: string, path: string): Promise<unknown> {
  const response = await fetch(new URL(path, url), { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!response.ok) throw new Error(`Server responded ${response.status}`)
  return response.json()
}

/** The only place in this feature that talks to the server or to main. */
export const serverStatusRepository: ServerStatusRepository = {
  load: loadServer,
  async choose(url) {
    await requireApi('Choosing a server needs the desktop app').setServer(url)
  },
  async health(url) {
    const health = HealthSchema.safeParse(await getJson(url, '/health'))
    if (!health.success) throw new Error('Unexpected /health response')
    return health.data
  },
  async instance(url) {
    const instance = InstanceInfoSchema.safeParse(await getJson(url, '/api/instance'))
    if (!instance.success) throw new Error('Not a co-write server')
    return instance.data
  },
  cachedInstance(url) {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(cacheKey(url)) ?? 'null')
      return InstanceInfoSchema.safeParse(value).data ?? null
    } catch {
      return null
    }
  },
  cacheInstance(url, instance) {
    try {
      localStorage.setItem(cacheKey(url), JSON.stringify(instance))
    } catch {
      // A cache; without it the app only learns the sign-in mode once the server answers.
    }
  },
}
