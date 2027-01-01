import { fileThemeName, MAX_THEME_BYTES, type SpellcheckLanguage } from '@co-write/shared'
import { hasTheme, MAX_THEMES, readSettings, withChange, type Settings } from '@/kit/settings'
import { DEFAULT_THEME, FORMER_THEME, themeOf } from '@/kit/themes'
import { themeFromVsCode } from '@/kit/vscode-theme'
import { useInstalledThemes, useSettings } from './model'
import { settingsRepository, type SettingsRepository } from './repository'

export interface SettingsDeps {
  readonly model: typeof useSettings
  readonly installed: typeof useInstalledThemes
  readonly repository: SettingsRepository
  readonly newId: () => string
}

/** Settings that are simply on or off. */
export type Switch = {
  [Key in keyof Settings]: Settings[Key] extends boolean ? Key : never
}[keyof Settings]

export function createSettingsIntents(deps: SettingsDeps) {
  const { model, installed, repository, newId } = deps
  const current = () => model.getState().state.settings
  /** What main was told last. It hears about these at the start and on a change. */
  let checked: string | null = null
  let allowed: boolean | null = null
  let background: string | null = null
  const tellMain = (settings: Settings) => {
    const { spellcheck, languages, remoteImages } = settings
    const color = themeOf(settings).colors.background
    if (color !== background) repository.setBackground(color)
    background = color
    const check = spellcheck ? languages : []
    if (check.join() !== checked) repository.checkSpelling(check)
    checked = check.join()
    if (remoteImages !== allowed) repository.allowRemoteImages(remoteImages)
    allowed = remoteImages
  }
  const adopt = (settings: Settings) => {
    model.getState().go({ tag: 'ready', settings })
    tellMain(settings)
  }

  /** Stored at once: by the next start, this is not a new install either. */
  const firstTheme = (settings: Settings): Settings => {
    const theme = repository.usedBefore() ? FORMER_THEME : DEFAULT_THEME
    const chosen = { ...settings, theme }
    repository.store(chosen)
    return chosen
  }

  return {
    /** Restores the stored settings and follows changes made in other windows. */
    start(): () => void {
      const raw = repository.load()
      const settings = readSettings(raw)
      adopt(hasTheme(raw) ? settings : firstTheme(settings))
      return repository.onChange((raw) => adopt(readSettings(raw)))
    },

    /** Applies and stores a change; one that is out of range is ignored. */
    update(change: Partial<Settings>): void {
      const before = current()
      const next = withChange(before, change)
      const changes = Object.keys(change) as (keyof Settings)[]
      if (!next || changes.every((key) => next[key] === before[key])) return
      repository.store(next) // first: main may reload this window
      adopt(next)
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

    /** Adds the VS Code theme in a file, and shows it. Fails with what is wrong with the file. */
    async importTheme(file: Pick<File, 'name' | 'size' | 'text'>): Promise<null> {
      if (file.size > MAX_THEME_BYTES) throw new Error('That file is too large for a theme')
      this.addTheme(await file.text(), fileThemeName(file.name))
      return null
    },

    /** Looks for the themes of VS Code extensions. */
    async findInstalled(): Promise<void> {
      const themes = await repository.installedThemes().catch(() => [])
      installed.getState().go({ tag: 'listed', themes })
    },

    /** Adds one of those, and shows it. */
    async addInstalled(id: string): Promise<null> {
      this.addTheme(await repository.readInstalledTheme(id), 'VS Code')
      return null
    },

    /** Instead of the added one with the same name, if there is one: it may be a newer version. */
    addTheme(text: string, fileName: string): void {
      const theme = { id: newId(), ...themeFromVsCode(text, fileName) }
      const others = current().themes.filter(({ name }) => name !== theme.name)
      if (others.length >= MAX_THEMES) throw new Error('Remove a theme first: there are too many')
      this.update({ theme: theme.id, themes: [...others, theme] })
    },

    removeTheme(id: string): void {
      const { theme, themes } = current()
      this.update({
        theme: theme === id ? DEFAULT_THEME : theme,
        themes: themes.filter((other) => other.id !== id),
      })
    },
  }
}

export const settingsIntents = createSettingsIntents({
  model: useSettings,
  installed: useInstalledThemes,
  repository: settingsRepository,
  newId: () => crypto.randomUUID(),
})
