// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
afterEach(() => void Reflect.deleteProperty(window, 'api'))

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

  it('asks main about the machine', async () => {
    const api = {
      usedBefore: true,
      setBackground: vi.fn(async () => {}),
      listInstalledThemes: vi.fn(async () => [{ id: 'a', name: 'A' }]),
      readInstalledTheme: vi.fn(async (id: string) => `theme ${id}`),
    }
    Object.assign(window, { api })
    const repository = createSettingsRepository(storage)
    expect(repository.usedBefore()).toBe(true)
    repository.setBackground('#ffffff')
    expect(api.setBackground).toHaveBeenCalledExactlyOnceWith('#ffffff')
    expect(await repository.installedThemes()).toEqual([{ id: 'a', name: 'A' }])
    expect(await repository.readInstalledTheme('a')).toBe('theme a')
  })

  it('does without main', async () => {
    const repository = createSettingsRepository(storage)
    expect(repository.usedBefore()).toBe(false)
    expect(() => repository.setBackground('#ffffff')).not.toThrow()
    expect(await repository.installedThemes()).toEqual([])
    await expect(repository.readInstalledTheme('a')).rejects.toThrow()
  })
})
