import { ServerUrlSchema, type InstanceInfo } from '@co-write/shared'
import { instanceOf, useServerStatus, type ServerStatus } from './model'
import { serverStatusRepository, type ServerStatusRepository } from './repository'

export interface ServerStatusDeps {
  readonly model: typeof useServerStatus
  readonly repository: ServerStatusRepository
  readonly now: () => number
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : 'Unknown error'

/** Everything the user can ask for, and everything that happens as a result. */
export function createServerStatusIntents({ model, repository, now }: ServerStatusDeps) {
  const go = (next: ServerStatus) => model.getState().go(next)

  async function check(url: string, known: InstanceInfo | null): Promise<void> {
    go({ tag: 'checking', url, instance: known })
    try {
      const [{ version }, instance] = await Promise.all([
        repository.health(url),
        repository.instance(url),
      ])
      repository.cacheInstance(url, instance)
      go({ tag: 'online', url, instance, version, checkedAt: now() })
    } catch (error) {
      go({ tag: 'offline', url, instance: known, reason: message(error), checkedAt: now() })
    }
  }

  return {
    /** Loads the chosen server and checks it; resolves once the sign-in mode is as known as it gets. */
    async start(): Promise<void> {
      if (model.getState().state.tag !== 'loading') return
      const url = await repository.load().catch(() => null)
      if (!url) return go({ tag: 'none' })
      await check(url, repository.cachedInstance(url))
    },

    async checkServer(): Promise<void> {
      const state = model.getState().state
      // Nothing to check yet, or a check is already in flight.
      if (!('url' in state) || !model.getState().can('checking')) return
      await check(state.url, instanceOf(state))
    },

    /** Switches to another server. Returns why the address is unusable, or null (the page reloads). */
    async choose(address: string): Promise<string | null> {
      const parsed = ServerUrlSchema.safeParse(address)
      if (!parsed.success) return parsed.error.issues[0]?.message ?? 'Invalid address'
      const state = model.getState().state
      if ('url' in state && state.url === parsed.data) return null
      await repository.choose(parsed.data)
      return null
    },
  }
}

export const serverStatusIntents = createServerStatusIntents({
  model: useServerStatus,
  repository: serverStatusRepository,
  now: Date.now,
})
