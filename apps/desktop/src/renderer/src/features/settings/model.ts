import type { InstalledTheme } from '@co-write/shared'
import { createDfaModel } from '@/kit/dfa'
import { DEFAULT_SETTINGS, type Settings } from '@/kit/settings'

/** The defaults until the stored settings are read, so there is always something to apply. */
export interface SettingsState {
  readonly tag: 'ready'
  readonly settings: Settings
}

export const useSettings = createDfaModel<SettingsState>(
  { tag: 'ready', settings: DEFAULT_SETTINGS },
  { ready: ['ready'] },
)

/** The color themes of the VS Code extensions on this machine, as they were last looked for. */
export interface InstalledThemes {
  readonly tag: 'listed'
  readonly themes: readonly InstalledTheme[]
}

export const useInstalledThemes = createDfaModel<InstalledThemes>(
  { tag: 'listed', themes: [] },
  { listed: ['listed'] },
)
