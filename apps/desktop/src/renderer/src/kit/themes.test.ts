import { describe, expect, it } from 'vitest'
import { contrast, distance } from './color'
import { DEFAULT_THEME, PRESETS, themeCss, themeOf, ThemeSchema, type Theme } from './themes'
import { COLOR_TOKENS } from './vscode-theme'

const [preset] = PRESETS as [Theme]

it('comes with four themes', () => {
  expect(PRESETS.map(({ id, name, dark }) => [id, name, dark])).toEqual([
    ['classic-dark', 'Classic Dark', true],
    ['classic-light', 'Classic Light', false],
    ['wolfrose-dark', 'WolfRose Dark', true],
    ['wolfrose-light', 'WolfRose Light', false],
  ])
})

describe.each(PRESETS.map((theme) => [theme.name, theme] as const))('%s', (_name, theme) => {
  const { colors } = theme

  it('is a theme like any other', () => {
    expect(ThemeSchema.parse(theme)).toEqual(theme)
  })

  it('can be read', () => {
    for (const layer of [colors.background, colors.surface, colors.raised]) {
      expect(contrast(colors.foreground, layer)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(colors['subtle-foreground'], layer)).toBeGreaterThanOrEqual(3)
    }
    expect(contrast(colors['muted-foreground'], colors.background)).toBeGreaterThanOrEqual(2.5)
    expect(contrast(colors.primary, colors.background)).toBeGreaterThanOrEqual(3)
    expect(contrast(colors['primary-foreground'], colors.primary)).toBeGreaterThanOrEqual(3)
    for (const token of COLOR_TOKENS.filter((name) => /^(?:syntax|markup)-/.test(name))) {
      expect(contrast(colors[token], colors.background), token).toBeGreaterThanOrEqual(2.5)
    }
  })

  it('tells its layers apart', () => {
    expect(distance(colors.surface, colors.background)).toBeGreaterThanOrEqual(8)
    expect(distance(colors.raised, colors.background)).toBeGreaterThanOrEqual(8)
    expect(distance(colors.raised, colors.surface)).toBeGreaterThanOrEqual(8)
  })
})

describe('themeOf', () => {
  const own: Theme = { ...preset, id: 'own', name: 'Own' }

  it('finds presets and added themes', () => {
    expect(themeOf({ theme: 'wolfrose-light', themes: [] }).name).toBe('WolfRose Light')
    expect(themeOf({ theme: 'own', themes: [own] })).toBe(own)
  })

  it('has Classic Dark for one that is gone', () => {
    expect(DEFAULT_THEME).toBe('classic-dark')
    expect(themeOf({ theme: 'own', themes: [] }).id).toBe(DEFAULT_THEME)
  })
})

describe('themeCss', () => {
  it('sets every color, and whether the page is dark', () => {
    const css = themeCss(preset)
    for (const token of COLOR_TOKENS) expect(css).toContain(`--${token}:${preset.colors[token]};`)
    expect(css).toMatch(/^:root\{color-scheme:dark;(?:--[a-z-]+:#[0-9a-f]{6,8};)+\}$/)
    expect(themeCss({ ...preset, dark: false })).toContain('color-scheme:light;')
  })

  it('writes nothing but colors, even if it is handed something else', () => {
    const evil = { ...preset, colors: { ...preset.colors, ring: '#fff;}body{display:none' } }
    expect(() => themeCss(evil)).toThrow()
  })
})

describe('ThemeSchema', () => {
  const ok = (theme: unknown) => ThemeSchema.safeParse(theme).success

  it.each([
    '#fff;}body{display:none',
    '#ffffff</style><script>alert(1)</script>',
    'url(https://evil.example/x)',
    'var(--x)',
    'red',
    '#FFFFFF\n',
    '#fff',
    7,
    null,
  ])('refuses the color %j', (ring) => {
    expect(ok({ ...preset, colors: { ...preset.colors, ring } })).toBe(false)
  })

  it('refuses a theme that lacks something, and drops what it does not know', () => {
    const lacking = Object.fromEntries(Object.entries(preset.colors).slice(1))
    expect(ok({ ...preset, colors: lacking })).toBe(false)
    expect(ok({ ...preset, id: undefined })).toBe(false)
    expect(ok({ ...preset, dark: 'yes' })).toBe(false)
    expect(ThemeSchema.parse({ ...preset, css: 'x' })).toEqual(preset)
  })
})
