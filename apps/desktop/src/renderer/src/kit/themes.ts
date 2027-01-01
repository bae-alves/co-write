import { z } from 'zod'
import { rewrite } from './color'
import { COLOR_TOKENS, themeFromVsCode, type ColorToken } from './vscode-theme'

/** As `rewrite` writes it. Stored themes are checked again: anything could be in the storage. */
const ColorSchema = z.string().regex(/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/)

export const ThemeSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(256),
  dark: z.boolean(),
  colors: z.record(z.enum(COLOR_TOKENS), ColorSchema),
})

/** The colors of the whole app. */
export interface Theme {
  readonly id: string
  readonly name: string
  readonly dark: boolean
  readonly colors: Readonly<Record<ColorToken, string>>
}

const files = import.meta.glob<string>('../themes/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** The themes that come with the app: every VS Code theme in `themes/`, by file name. */
export const PRESETS: readonly Theme[] = Object.entries(files).map(([path, text]) => {
  const id = path.replace(/^.*\/|\.json$/g, '')
  return { id, ...themeFromVsCode(text, id) }
})

export const DEFAULT_THEME = 'classic-dark'
/** What the app looked like before it had themes. Whoever knows it like that keeps it. */
export const FORMER_THEME = 'wolfrose-dark'

/** The chosen theme, or the default one if it is gone. */
export function themeOf(settings: {
  readonly theme: string
  readonly themes: readonly Theme[]
}): Theme {
  const all = [...PRESETS, ...settings.themes]
  return all.find(({ id }) => id === settings.theme) ?? all.find(({ id }) => id === DEFAULT_THEME)!
}

/** The theme as a stylesheet: the variables that `styles/tokens.css` and the editor build on. */
export function themeCss({ dark, colors }: Theme): string {
  const variables = COLOR_TOKENS.map((token) => `--${token}:${rewrite(colors[token])};`)
  return `:root{color-scheme:${dark ? 'dark' : 'light'};${variables.join('')}}`
}
