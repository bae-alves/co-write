import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createServerStatusIntents } from './intent'
import { useServerStatus } from './model'
import type { ServerStatusRepository } from './repository'

const URL = 'https://write.example.org'
const accounts = { auth: 'accounts', oauth: [] } as const

function fakeRepository(overrides: Partial<ServerStatusRepository> = {}): ServerStatusRepository {
  return {
    load: async () => URL,
    choose: vi.fn(async () => {}),
    health: async () => ({ version: '1.2.3' }),
    instance: async () => accounts,
    cachedInstance: () => null,
    cacheInstance: vi.fn(),
    ...overrides,
  }
}

function setup(overrides: Partial<ServerStatusRepository> = {}) {
  const repository = fakeRepository(overrides)
  const intents = createServerStatusIntents({ model: useServerStatus, repository, now: () => 42 })
  return { intents, repository, state: () => useServerStatus.getState().state }
}

beforeEach(() => {
  useServerStatus.setState(useServerStatus.getInitialState(), true)
})

describe('start', () => {
  it('stays without a server until one is chosen', async () => {
    const { intents, state } = setup({ load: async () => null })
    await intents.start()
    expect(state()).toEqual({ tag: 'none' })
  })

  it('goes online with the instance info, and remembers it', async () => {
    const { intents, state, repository } = setup()
    await intents.start()
    expect(state()).toEqual({
      tag: 'online',
      url: URL,
      instance: accounts,
      version: '1.2.3',
      checkedAt: 42,
    })
    expect(repository.cacheInstance).toHaveBeenCalledWith(URL, accounts)
  })

  it('goes offline with the reason, knowing the sign-in mode from last time', async () => {
    const open = { auth: 'none', oauth: [] } as const
    const { intents, state } = setup({
      cachedInstance: () => open,
      health: async () => {
        throw new Error('boom')
      },
    })
    await intents.start()
    expect(state()).toEqual({
      tag: 'offline',
      url: URL,
      instance: open,
      reason: 'boom',
      checkedAt: 42,
    })
  })

  it('treats a server without /api/instance as offline', async () => {
    const { intents, state } = setup({
      instance: async () => {
        throw new Error('Not a co-write server')
      },
    })
    await intents.start()
    expect(state()).toMatchObject({ tag: 'offline', reason: 'Not a co-write server' })
  })
})

describe('checkServer', () => {
  it('shows checking while in flight and ignores a second request', async () => {
    let calls = 0
    let finish!: () => void
    const { intents, state } = setup({
      health: () => {
        calls += 1
        return new Promise((resolve) => (finish = () => resolve({ version: 'x' })))
      },
    })
    const first = intents.start()
    await vi.waitFor(() => expect(calls).toBe(1))
    expect(state().tag).toBe('checking')
    await intents.checkServer()
    finish()
    await first
    expect(calls).toBe(1)
    expect(state().tag).toBe('online')
  })

  it('can re-check after going offline', async () => {
    let healthy = false
    const { intents, state } = setup({
      health: async () => {
        if (!healthy) throw new Error('down')
        return { version: 'ok' }
      },
    })
    await intents.start()
    expect(state().tag).toBe('offline')
    healthy = true
    await intents.checkServer()
    expect(state().tag).toBe('online')
  })
})

describe('choose', () => {
  it('stores a valid address as an origin', async () => {
    const { intents, repository } = setup({ load: async () => null })
    await intents.start()
    expect(await intents.choose('192.168.1.5:8080/')).toBeNull()
    expect(repository.choose).toHaveBeenCalledWith('https://192.168.1.5:8080')
  })

  it('explains an unusable address without storing it', async () => {
    const { intents, repository } = setup()
    expect(await intents.choose('ftp://x')).toMatch(/server address/)
    expect(repository.choose).not.toHaveBeenCalled()
  })

  it('does nothing when the server stays the same', async () => {
    const { intents, repository } = setup()
    await intents.start()
    expect(await intents.choose(`${URL}/`)).toBeNull()
    expect(repository.choose).not.toHaveBeenCalled()
  })
})
