import type { SpellcheckLanguage } from '@co-write/shared'
import { readSettings, withChange, type Settings } from '@/kit/settings'
import { useSettings } from './model'
import { settingsRepository, type SettingsRepository } from './repository'

export interface SettingsDeps {
  readonly model: typeof useSettings
  readonly repository: SettingsRepository
}

/** Settings that are simply on or off. */
export type Switch = {
  [Key in keyof Settings]: Settings[Key] extends boolean ? Key : never
}[keyof Settings]

export function createSettingsIntents({ model, repository }: SettingsDeps) {
  const current = () => model.getState().state.settings
  let checked: string | null = null
  const adopt = (settings: Settings) => {
    model.getState().go({ tag: 'ready', settings })
    const languages = settings.spellcheck ? settings.languages : []
    if (languages.join() === checked) return
    checked = languages.join()
    repository.checkSpelling(languages)
  }

  return {
    /** Restores the stored settings and follows changes made in other windows. */
    start(): () => void {
      adopt(readSettings(repository.load()))
      return repository.onChange((raw) => adopt(readSettings(raw)))
    },

    /** Applies and stores a change; one that is out of range is ignored. */
    update(change: Partial<Settings>): void {
      const before = current()
      const next = withChange(before, change)
      const changes = Object.keys(change) as (keyof Settings)[]
      if (!next || changes.every((key) => next[key] === before[key])) return
      adopt(next)
      repository.store(next)
    },

    toggle(key: Switch): void {
      this.update({ [key]: !current()[key] })
    },

    toggleLanguage(language: SpellcheckLanguage): void {
      const { languages } = current()
      this.update({
        languages: languages.includes(language)
          ? languages.filter((other) => other !== language)
          : [...languages, language],
      })
    },
  }
}

export const settingsIntents = createSettingsIntents({
  model: useSettings,
  repository: settingsRepository,
})
