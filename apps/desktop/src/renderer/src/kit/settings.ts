import { SpellcheckLanguagesSchema } from '@co-write/shared'
import { z } from 'zod'
import { DEFAULT_THEME, ThemeSchema } from './themes'

export const FONT_SIZE = { min: 8, max: 32 } as const
export const TAB_SIZE = { min: 1, max: 8 } as const
/** How many themes can be added. */
export const MAX_THEMES = 50

const fields = {
  /** The id of a preset or of one of `themes`. */
  theme: z.string().min(1).max(64),
  /** Those the user added. */
  themes: z.array(ThemeSchema).max(MAX_THEMES),
  /** Of the editor, in pixels. */
  fontSize: z.int().min(FONT_SIZE.min).max(FONT_SIZE.max),
  tabSize: z.int().min(TAB_SIZE.min).max(TAB_SIZE.max),
  /** Indent with spaces rather than a tab. */
  insertSpaces: z.boolean(),
  wrap: z.boolean(),
  lineNumbers: z.boolean(),
  spellcheck: z.boolean(),
  /** To check spelling in, while `spellcheck` is on. */
  languages: SpellcheckLanguagesSchema,
  /** Save without being asked: once typing pauses (`delay`), or when the focus leaves (`blur`). */
  autoSave: z.enum(['off', 'delay', 'blur']),
  /** Load https images in the preview, which tells their hosts who is reading. */
  remoteImages: z.boolean(),
}
const SettingsSchema = z.object(fields)

/** What the user can change about the app, per machine. */
export type Settings = Readonly<z.infer<typeof SettingsSchema>>

export const DEFAULT_SETTINGS: Settings = {
  theme: DEFAULT_THEME,
  themes: [],
  fontSize: 14,
  tabSize: 2,
  insertSpaces: true,
  wrap: true,
  lineNumbers: true,
  spellcheck: true,
  languages: ['en-US'],
  autoSave: 'off',
  remoteImages: false,
}

/** Stored settings, with the default for every value that is missing or makes no sense. */
export function readSettings(raw: unknown): Settings {
  const stored = z.record(z.string(), z.unknown()).safeParse(raw).data ?? {}
  const good = Object.entries(fields).flatMap(([key, schema]) => {
    const value = schema.safeParse(stored[key])
    return value.success ? [[key, value.data]] : []
  })
  // One by one: a bad theme must not take the others with it.
  const themes = [stored['themes']]
    .flat()
    .flatMap((theme) => ThemeSchema.safeParse(theme).data ?? [])
    .slice(0, MAX_THEMES)
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(good), themes }
}

/** `settings` with `change` applied, or null if that would not be valid. */
export function withChange(settings: Settings, change: Partial<Settings>): Settings | null {
  return SettingsSchema.safeParse({ ...settings, ...change }).data ?? null
}

/** Whether stored settings say which theme to show. Those from before there were any don't. */
export const hasTheme = (raw: unknown): boolean =>
  typeof raw === 'object' && raw !== null && Object.hasOwn(raw, 'theme')
