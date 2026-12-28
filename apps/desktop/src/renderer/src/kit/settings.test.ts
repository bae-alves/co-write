import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, readSettings, withChange } from './settings'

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
