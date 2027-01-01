/** Of a theme file. The largest ones people use are a third of it. */
export const MAX_THEME_BYTES = 1024 * 1024

/** A text, or the rest of the file if it never ends: that way, no part is ever read twice. */
const TEXT = String.raw`"(?:[^"\\]|\\[\s\S]?)*(?:"|$)`
const COMMENTS = new RegExp(String.raw`(${TEXT})|//[^\n]*|/\*[\s\S]*?(?:\*/|$)`, 'g')
const LAST_COMMAS = new RegExp(String.raw`(${TEXT})|,(?=\s*[}\]])`, 'g')

/** JSON as VS Code reads it: with comments, and with commas after the last item. */
export function parseJsonc(text: string): unknown {
  return JSON.parse(
    text
      .replace(/^\ufeff/, '')
      .replace(COMMENTS, (_all, kept: string | undefined) => kept ?? ' ')
      .replace(LAST_COMMAS, (_all, kept: string | undefined) => kept ?? ''),
  )
}

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

/** The only way a theme may write a color. Nothing else of a file ever gets near a stylesheet. */
export const isHexColor = (value: unknown): value is string =>
  typeof value === 'string' && HEX.test(value)

/** What co-write reads of a VS Code color theme. */
export interface VsCodeTheme {
  readonly name?: string | undefined
  readonly type?: string | undefined
  /** Another file that this one changes, by relative path. */
  readonly include?: string | undefined
  readonly colors: Readonly<Record<string, string>>
  readonly tokenColors: readonly ScopeColor[]
}
export interface ScopeColor {
  readonly scope: readonly string[]
  readonly settings: { readonly foreground: string }
}

const MAX_NAME = 64

/**
 * The first of `names` that says anything, as one short line of characters that can be seen. Themes
 * are called what their authors like, so it is only ever good for showing it as text.
 */
export const themeName = (...names: readonly (string | undefined)[]): string =>
  names
    .map((name) => [...(name ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim()].slice(0, MAX_NAME))
    .find((name) => name.length > 0)
    ?.join('') ?? 'Theme'

/** What a theme without a name of its own is called. */
export const fileThemeName = (fileName: string): string =>
  fileName.replace(/(?:-color-theme)?\.jsonc?$/i, '')

const field = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, name)
    ? (value as Record<string, unknown>)[name]
    : undefined

const scopesOf = (scope: unknown): string[] =>
  [scope]
    .flat()
    .flatMap((part) => (typeof part === 'string' ? part.split(',') : []))
    .map((part) => part.trim())
    .filter((part) => part !== '')

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

const THEME_TYPES: readonly unknown[] = ['dark', 'light', 'hc', 'hcDark', 'hcLight']

const colorsOf = (colors: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(colors ?? {}).filter((entry): entry is [string, string] => isHexColor(entry[1])),
  )

const scopeColorsOf = (rules: unknown): ScopeColor[] =>
  (Array.isArray(rules) ? (rules as unknown[]) : []).flatMap((rule) => {
    const scope = scopesOf(field(rule, 'scope'))
    const foreground = field(field(rule, 'settings'), 'foreground')
    return scope.length > 0 && isHexColor(foreground) ? [{ scope, settings: { foreground } }] : []
  })

/**
 * Reads a VS Code theme file, or fails with a message for whoever picked it. Made anew of what is
 * known and as it should be: the rest of the file is left behind rather than refused.
 */
export function parseVsCodeTheme(text: string): VsCodeTheme {
  let file: unknown
  try {
    file = parseJsonc(text)
  } catch {
    // Reported below.
  }
  if (typeof file !== 'object' || file === null || Array.isArray(file)) {
    throw new Error('That is not a VS Code color theme')
  }
  const type = field(file, 'type')
  return {
    name: textOf(field(file, 'name')),
    type: THEME_TYPES.includes(type) ? textOf(type) : undefined,
    include: textOf(field(file, 'include')) || undefined,
    colors: colorsOf(field(file, 'colors')),
    tokenColors: scopeColorsOf(field(file, 'tokenColors')),
  }
}
