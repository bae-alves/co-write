import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, MAX_THEMES, readSettings, withChange } from './settings'
import { PRESETS, type Theme } from './themes'

const ownTheme = (id: string): Theme => ({ ...PRESETS[0]!, id, name: id })

describe('readSettings', () => {
  it.each([null, undefined, 42, 'x', [], {}])('falls back to the defaults for %j', (raw) => {
    expect(readSettings(raw)).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps every good value and replaces only the bad ones', () => {
    expect(readSettings({ fontSize: 20, tabSize: 'wide', wrap: false, unknown: 1 })).toEqual({
      ...DEFAULT_SETTINGS,
      fontSize: 20,
      wrap: false,
    })
  })

  it('keeps only a list of languages the app can check', () => {
    expect(readSettings({ languages: ['pt-BR'] }).languages).toEqual(['pt-BR'])
    expect(readSettings({ autoSave: 'blur' }).autoSave).toBe('blur')
    expect(readSettings({ autoSave: true }).autoSave).toBe('off')
    expect(readSettings({ languages: ['xx'] }).languages).toEqual(DEFAULT_SETTINGS.languages)
  })

  it.each([7, 33, 14.5, Number.NaN])('refuses a font size of %s', (fontSize) => {
    expect(readSettings({ fontSize }).fontSize).toBe(DEFAULT_SETTINGS.fontSize)
  })
})

describe('themes', () => {
  it('is Classic Dark, without any added', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ theme: 'classic-dark', themes: [] })
  })

  it('keeps the added ones and the choice', () => {
    const stored = { theme: 'a', themes: [ownTheme('a'), ownTheme('b')] }
    expect(readSettings(stored)).toEqual({ ...DEFAULT_SETTINGS, ...stored })
  })

  it('drops only those that are not as they should be', () => {
    const evil = { ...ownTheme('b').colors, ring: '#fff;}body{display:none' }
    const themes = [ownTheme('a'), { ...ownTheme('b'), colors: evil }, 7, null, ownTheme('c')]
    const settings = readSettings({ fontSize: 20, theme: 7, themes })
    expect(settings).toMatchObject({ fontSize: 20, theme: DEFAULT_SETTINGS.theme })
    expect(settings.themes.map(({ id }) => id)).toEqual(['a', 'c'])
    expect(readSettings({ themes: 'x' }).themes).toEqual([])
  })

  it('has room for so many', () => {
    const themes = Array.from({ length: MAX_THEMES }, (_, index) => ownTheme(String(index)))
    expect(withChange(DEFAULT_SETTINGS, { themes })?.themes).toHaveLength(MAX_THEMES)
    expect(withChange(DEFAULT_SETTINGS, { themes: [...themes, ownTheme('x')] })).toBeNull()
  })
})

describe('withChange', () => {
  it('applies a valid change', () => {
    expect(withChange(DEFAULT_SETTINGS, { tabSize: 4 })).toEqual({
      ...DEFAULT_SETTINGS,
      tabSize: 4,
    })
  })

  it('refuses an invalid one as a whole', () => {
    expect(withChange(DEFAULT_SETTINGS, { tabSize: 0, wrap: false })).toBeNull()
    expect(withChange(DEFAULT_SETTINGS, { autoSave: 'always' as never })).toBeNull()
  })
})
