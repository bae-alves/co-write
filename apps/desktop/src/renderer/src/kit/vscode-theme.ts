import { isHexColor, parseVsCodeTheme, themeName, type VsCodeTheme } from '@co-write/shared'
import { contrast, distance, fade, flatten, luminance, mix, rewrite } from './color'

/** Every color of the app, by the name of its CSS variable. */
export const COLOR_TOKENS = [
  'background',
  'surface',
  'raised',
  'foreground',
  'subtle-foreground',
  'muted-foreground',
  'primary',
  'primary-hover',
  'primary-foreground',
  'destructive',
  'success',
  'warning',
  'info',
  'link',
  'link-active',
  'input',
  'ring',
  'selection',
  'scrollbar',
  'scrollbar-hover',
  'syntax-comment',
  'syntax-punctuation',
  'syntax-string',
  'syntax-keyword',
  'syntax-type',
  'syntax-function',
  'syntax-variable',
  'syntax-constant',
  'syntax-inserted',
  'markup-heading',
  'markup-strong',
  'markup-emphasis',
  'markup-code',
  'markup-list',
] as const
export type ColorToken = (typeof COLOR_TOKENS)[number]
export type ThemeColors = Readonly<Record<ColorToken, string>>

export interface ConvertedTheme {
  readonly name: string
  /** Whether the background is. */
  readonly dark: boolean
  readonly colors: ThemeColors
}

const HOW_TO_COMPLETE =
  'In VS Code, choose it, run “Developer: Generate Color Theme From Current Settings” and import what that writes.'

/** Colors closer to each other than this look the same next to each other. */
const APART = 8

const INVISIBLE = /^#(?:...0|.{6}00)$/

/** What the theme colors `scope` in: the rule that names most of it, and of those the last. */
function scopeColor({ tokenColors }: VsCodeTheme, scope: string): string | null {
  let longest = 0
  let color: string | null = null
  for (const rule of tokenColors) {
    for (const selector of rule.scope) {
      if (selector.length < longest) continue
      if (scope !== selector && !scope.startsWith(`${selector}.`)) continue
      longest = selector.length
      color = rule.settings.foreground
    }
  }
  return color
}

function backgroundOf({ type, colors }: VsCodeTheme): string {
  const own = Object.hasOwn(colors, 'editor.background') ? colors['editor.background'] : undefined
  if (own !== undefined) return flatten(own, '#000000')
  if (type === undefined) {
    throw new Error(`This theme does not say what its background is. ${HOW_TO_COMPLETE}`)
  }
  return type === 'light' || type === 'hcLight' ? '#ffffff' : '#1e1e1e' // VS Code's own
}

/**
 * The colors of a VS Code theme, for co-write. What a theme leaves out is made of what it has, and
 * what could not be seen or read here is replaced. Every color is written anew, so that nothing of
 * the file but its name goes any further.
 */
function convert(theme: VsCodeTheme): Omit<ConvertedTheme, 'name'> {
  const background = backgroundOf(theme)
  const dark = luminance(background) < 0.18
  const byType = (ifDark: string, ifLight: string) => (dark ? ifDark : ifLight)

  /** Those of `keys` that the theme has, except for what can't be seen at all. */
  const all = (keys: readonly string[]): string[] =>
    keys
      .map((key) => (Object.hasOwn(theme.colors, key) ? theme.colors[key] : undefined))
      .filter((color): color is string => isHexColor(color) && !INVISIBLE.test(color))
  const first = (...keys: string[]): string | null => {
    const [color] = all(keys)
    return color === undefined ? null : rewrite(color)
  }
  const solids = (keys: readonly string[]) => all(keys).map((color) => flatten(color, background))
  const solid = (...keys: string[]): string | null => solids(keys)[0] ?? null
  const legible = (on: string, least: number, ...keys: string[]): string | null =>
    solids(keys).find((color) => contrast(color, on) >= least) ?? null
  const apartFrom = (others: readonly string[], ...keys: string[]): string | null =>
    solids(keys).find((color) => others.every((other) => distance(color, other) >= APART)) ?? null
  const scope = (...names: string[]): string | null => {
    for (const name of names) {
      const color = scopeColor(theme, name)
      if (color) return flatten(color, background)
    }
    return null
  }

  const foreground = solid('editor.foreground', 'foreground') ?? byType('#d4d4d4', '#000000')
  const surface =
    solid('sideBar.background', 'editorGroupHeader.tabsBackground') ??
    mix(foreground, background, 0.05)
  const raised =
    apartFrom(
      [background, surface],
      'dropdown.background',
      'quickInput.background',
      'editorWidget.background',
      'menu.background',
    ) ?? mix(foreground, background, 0.14)
  const muted =
    legible(
      background,
      2.5,
      'input.placeholderForeground',
      'tab.inactiveForeground',
      'editorLineNumber.foreground',
    ) ?? mix(foreground, background, 0.5)
  const primary =
    legible(
      background,
      3,
      'activityBarBadge.background',
      'button.background',
      'focusBorder',
      'editorCursor.foreground',
      'textLink.foreground',
    ) ?? foreground
  const onPrimary =
    legible(primary, 3, 'activityBarBadge.foreground', 'button.foreground') ??
    [background, foreground].find((color) => contrast(color, primary) >= 4.5) ??
    (contrast('#ffffff', primary) >= 4.5 ? '#ffffff' : '#000000')
  const buttonHover = solid('button.hoverBackground')
  const success =
    solid(
      'terminal.ansiGreen',
      'gitDecoration.addedResourceForeground',
      'editorGutter.addedBackground',
    ) ?? byType('#89d185', '#388a34')
  const link = solid('textLink.foreground', 'terminal.ansiBlue') ?? byType('#3794ff', '#006ab1')
  const string = scope('string.quoted.double') ?? foreground
  const type = scope('entity.name.type', 'support.type', 'entity.name.class') ?? foreground
  const constant = scope('constant.numeric', 'constant.language') ?? foreground

  const colors: ThemeColors = {
    background,
    surface,
    raised,
    foreground,
    'subtle-foreground':
      legible(background, 3, 'descriptionForeground', 'editorLineNumber.activeForeground') ??
      mix(foreground, background, 0.7),
    'muted-foreground': muted,
    primary,
    'primary-hover':
      buttonHover && solid('button.background') === primary
        ? buttonHover
        : mix(foreground, primary, 0.15),
    'primary-foreground': onPrimary,
    destructive:
      solid('errorForeground', 'editorError.foreground', 'terminal.ansiRed') ??
      byType('#f48771', '#a1260d'),
    success,
    warning:
      solid('editorWarning.foreground', 'terminal.ansiYellow') ?? byType('#cca700', '#bf8803'),
    info: solid('editorInfo.foreground', 'terminal.ansiCyan') ?? byType('#3794ff', '#1a85ff'),
    link,
    'link-active': solid('textLink.activeForeground') ?? link,
    input: apartFrom([raised], 'input.background') ?? surface,
    ring: solid('focusBorder') ?? primary,
    selection: first('editor.selectionBackground') ?? fade(primary, 0.2),
    scrollbar: first('scrollbarSlider.background') ?? fade(muted, 0.33),
    'scrollbar-hover': first('scrollbarSlider.hoverBackground') ?? fade(muted, 0.53),
    'syntax-comment': scope('comment.line') ?? muted,
    'syntax-punctuation': scope('punctuation.separator') ?? foreground,
    'syntax-string': string,
    'syntax-keyword': scope('keyword.control', 'storage.type') ?? foreground,
    'syntax-type': type,
    'syntax-function': scope('entity.name.function', 'support.function') ?? foreground,
    'syntax-variable': scope('variable.other.readwrite') ?? foreground,
    'syntax-constant': constant,
    'syntax-inserted': scope('markup.inserted') ?? success,
    'markup-heading': scope('markup.heading', 'entity.name.section') ?? type,
    'markup-strong': scope('markup.bold') ?? type,
    'markup-emphasis': scope('markup.italic') ?? constant,
    'markup-code': scope('markup.inline.raw') ?? string,
    'markup-list': scope('markup.list.unnumbered') ?? foreground,
  }
  return { dark, colors }
}

/** Converts a VS Code theme file, or fails with a message for whoever picked it. */
export function themeFromVsCode(text: string, fileName: string): ConvertedTheme {
  const theme = parseVsCodeTheme(text)
  if (theme.include !== undefined) {
    throw new Error(
      `This theme builds on another file, which can’t be read from here. ${HOW_TO_COMPLETE}`,
    )
  }
  return { name: themeName(theme.name, fileName), ...convert(theme) }
}
