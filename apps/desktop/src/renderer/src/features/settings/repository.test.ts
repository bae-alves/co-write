// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@/kit/settings'
import { createSettingsRepository } from './repository'

const KEY = 'co-write.settings'
const saved = new Map<string, string>()
const storage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
} as Storage

/** What Chromium fires in every other window when one of them writes to localStorage. */
const fromOtherWindow = (key: string | null, newValue: string | null) =>
  window.dispatchEvent(new StorageEvent('storage', { key, newValue }))

beforeEach(() => saved.clear())

describe('settings repository', () => {
  it('returns what was stored', () => {
    const repository = createSettingsRepository(storage)
    expect(repository.load()).toBeNull()
    repository.store({ ...DEFAULT_SETTINGS, fontSize: 18 })
    expect(repository.load()).toMatchObject({ fontSize: 18 })
  })

  it('treats broken JSON as nothing stored', () => {
    saved.set(KEY, '{')
    expect(createSettingsRepository(storage).load()).toBeNull()
  })

  it('survives a storage that is missing or refuses to work', () => {
    const broken = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('full')
      },
    } as unknown as Storage
    for (const target of [undefined, broken]) {
      const repository = createSettingsRepository(target)
      expect(repository.load()).toBeNull()
      expect(() => repository.store(DEFAULT_SETTINGS)).not.toThrow()
    }
  })

  it('reports changes made in other windows until unsubscribed', () => {
    const repository = createSettingsRepository(storage)
    const listener = vi.fn()
    const stop = repository.onChange(listener)
    saved.set(KEY, '{"wrap":false}')
    fromOtherWindow('co-write.columns', '{}')
    expect(listener).not.toHaveBeenCalled()
    fromOtherWindow(KEY, '{"wrap":false}')
    expect(listener).toHaveBeenCalledExactlyOnceWith({ wrap: false })
    fromOtherWindow(null, null) // storage cleared
    expect(listener).toHaveBeenCalledTimes(2)
    stop()
    fromOtherWindow(KEY, '{}')
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
