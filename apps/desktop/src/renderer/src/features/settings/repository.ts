import type { SpellcheckLanguage } from '@co-write/shared'
import type { Settings } from '@/kit/settings'
import { desktopApi } from '@/server/repository'

export interface SettingsRepository {
  /** Whatever was stored last, unchecked; null if nothing (readable) was. */
  load(): unknown
  store(settings: Settings): void
  /** Another window stored settings. Returns an unsubscribe function. */
  onChange(listener: (raw: unknown) => void): () => void
  /** Spelling is checked by Chromium, which takes its languages from main. */
  checkSpelling(languages: readonly SpellcheckLanguage[]): void
  /** Main decides what pages may load. It reloads every window if this changes. */
  allowRemoteImages(allowed: boolean): void
}

const KEY = 'co-write.settings'

/** Settings are per machine; they live in the renderer's localStorage, shared by all windows. */
export function createSettingsRepository(storage: Storage | undefined): SettingsRepository {
  const load = (): unknown => {
    try {
      return JSON.parse(storage?.getItem(KEY) ?? 'null')
    } catch {
      return null
    }
  }
  return {
    load,
    store(settings) {
      try {
        storage?.setItem(KEY, JSON.stringify(settings))
      } catch {
        // They still apply until the window closes.
      }
    },
    onChange(listener) {
      // Fires only in the windows that did not write; a null key means everything was cleared.
      const onStorage = ({ key }: StorageEvent) => {
        if (key === KEY || key === null) listener(load())
      }
      window.addEventListener('storage', onStorage)
      return () => window.removeEventListener('storage', onStorage)
    },
    checkSpelling: (languages) =>
      void desktopApi()
        ?.setSpellcheckLanguages(languages)
        .catch(() => {}),
    allowRemoteImages: (allowed) =>
      void desktopApi()
        ?.setRemoteImages(allowed)
        .catch(() => {}),
  }
}

export const settingsRepository = createSettingsRepository(
  typeof localStorage === 'undefined' ? undefined : localStorage,
)
