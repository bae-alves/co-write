import { SpellcheckLanguagesSchema } from '@co-write/shared'
import { z } from 'zod'

export const FONT_SIZE = { min: 8, max: 32 } as const
export const TAB_SIZE = { min: 1, max: 8 } as const

const fields = {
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
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(good) }
}

/** `settings` with `change` applied, or null if that would not be valid. */
export function withChange(settings: Settings, change: Partial<Settings>): Settings | null {
  return SettingsSchema.safeParse({ ...settings, ...change }).data ?? null
}
