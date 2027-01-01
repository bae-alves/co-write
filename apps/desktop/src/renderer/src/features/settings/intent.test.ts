import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_THEME_BYTES } from '@co-write/shared'
import { DEFAULT_SETTINGS, MAX_THEMES, type Settings } from '@/kit/settings'
import { PRESETS, type Theme } from '@/kit/themes'
import { createSettingsIntents } from './intent'
import { useInstalledThemes, useSettings } from './model'

const WITH_THEME = { theme: DEFAULT_SETTINGS.theme }

function setup(saved: unknown = WITH_THEME, { usedBefore = false } = {}) {
  let otherWindow: ((raw: unknown) => void) | null = null
  let ids = 0
  const repository = {
    load: vi.fn(() => saved),
    store: vi.fn((settings: Settings) => void (saved = settings)),
    checkSpelling: vi.fn(),
    allowRemoteImages: vi.fn(),
    usedBefore: vi.fn(() => usedBefore),
    setBackground: vi.fn(),
    installedThemes: vi.fn(async () => [{ id: '0123456789abcdef', name: 'Rose' }]),
    readInstalledTheme: vi.fn<(id: string) => Promise<string>>(async () =>
      themeFile({ name: 'Rose' }),
    ),
    onChange: vi.fn((listener: (raw: unknown) => void) => {
      otherWindow = listener
      return () => void (otherWindow = null)
    }),
  }
  const intents = createSettingsIntents({
    model: useSettings,
    installed: useInstalledThemes,
    repository,
    newId: () => `own-${++ids}`,
  })
  return { intents, repository, changeElsewhere: (raw: unknown) => otherWindow?.(raw) }
}

const settings = () => useSettings.getState().state.settings

const themeFile = (theme: object = {}) =>
  JSON.stringify({ colors: { 'editor.background': '#102030' }, ...theme })
const fileOf = (text: string, name = 'rose-color-theme.json') => new File([text], name)
const ownTheme = (id: string): Theme => ({ ...PRESETS[0]!, id, name: id })

beforeEach(() => {
  useSettings.setState(useSettings.getInitialState(), true)
  useInstalledThemes.setState(useInstalledThemes.getInitialState(), true)
})

describe('settings intents', () => {
  it('has the defaults before anything is loaded', () => {
    expect(settings()).toEqual(DEFAULT_SETTINGS)
  })

  it('restores what was stored, repairing bad values', () => {
    setup({ fontSize: 18, tabSize: -1 }).intents.start()
    expect(settings()).toEqual({ ...DEFAULT_SETTINGS, fontSize: 18 })
  })

  it('applies and stores a change', () => {
    const { intents, repository } = setup()
    intents.update({ lineNumbers: false })
    expect(settings()).toMatchObject({ lineNumbers: false })
    expect(repository.store).toHaveBeenCalledExactlyOnceWith(settings())
  })

  it('ignores a change out of range, or to the same value', () => {
    const { intents, repository } = setup()
    intents.update({ fontSize: 1000 })
    intents.update({ wrap: true })
    expect(settings()).toEqual(DEFAULT_SETTINGS)
    expect(repository.store).not.toHaveBeenCalled()
  })

  it('toggles a switch', () => {
    const { intents } = setup()
    intents.toggle('wrap')
    expect(settings().wrap).toBe(false)
    intents.toggle('wrap')
    expect(settings().wrap).toBe(true)
  })

  it('follows other windows without writing back, so two windows never echo each other', () => {
    const { intents, repository, changeElsewhere } = setup()
    const stop = intents.start()
    changeElsewhere({ ...DEFAULT_SETTINGS, fontSize: 22 })
    expect(settings().fontSize).toBe(22)
    expect(repository.store).not.toHaveBeenCalled()
    stop()
    changeElsewhere({ ...DEFAULT_SETTINGS, fontSize: 10 })
    expect(settings().fontSize).toBe(22)
  })

  it('tells main which languages to check, once per change', () => {
    const { intents, repository, changeElsewhere } = setup({ ...WITH_THEME, languages: ['pt-BR'] })
    intents.start()
    expect(repository.checkSpelling).toHaveBeenLastCalledWith(['pt-BR'])
    intents.update({ fontSize: 20 })
    expect(repository.checkSpelling).toHaveBeenCalledTimes(1)
    intents.update({ languages: ['pt-BR', 'en-US'] })
    expect(repository.checkSpelling).toHaveBeenLastCalledWith(['pt-BR', 'en-US'])
    changeElsewhere({ languages: ['de-DE'] })
    expect(repository.checkSpelling).toHaveBeenLastCalledWith(['de-DE'])
  })

  it('checks nothing while spelling is off, and the same languages once it is on again', () => {
    const { intents, repository } = setup({ languages: ['fr-FR'] })
    intents.start()
    intents.toggle('spellcheck')
    expect(repository.checkSpelling).toHaveBeenLastCalledWith([])
    intents.toggle('spellcheck')
    expect(repository.checkSpelling).toHaveBeenLastCalledWith(['fr-FR'])
  })

  it('tells main whether remote images may load, at the start and when it changes', () => {
    const { intents, repository, changeElsewhere } = setup()
    intents.start()
    expect(repository.allowRemoteImages).toHaveBeenCalledExactlyOnceWith(false)
    intents.update({ fontSize: 20 })
    expect(repository.allowRemoteImages).toHaveBeenCalledOnce()
    intents.toggle('remoteImages')
    expect(repository.allowRemoteImages).toHaveBeenLastCalledWith(true)
    changeElsewhere(DEFAULT_SETTINGS)
    expect(repository.allowRemoteImages).toHaveBeenLastCalledWith(false)
    expect(repository.allowRemoteImages).toHaveBeenCalledTimes(3)
  })

  it('stores the choice before main reloads the window for it', () => {
    const { intents, repository } = setup()
    intents.start()
    intents.toggle('remoteImages')
    const stored = repository.store.mock.invocationCallOrder[0] ?? Infinity
    expect(stored).toBeLessThan(repository.allowRemoteImages.mock.invocationCallOrder[1] ?? 0)
  })

  it('switches a language on and off', () => {
    const { intents } = setup()
    intents.toggleLanguage('pt-BR')
    expect(settings().languages).toEqual(['en-US', 'pt-BR'])
    intents.toggleLanguage('en-US')
    expect(settings().languages).toEqual(['pt-BR'])
  })

  it('builds on a change another window made in the meantime', () => {
    const { intents, changeElsewhere } = setup()
    intents.start()
    changeElsewhere({ ...DEFAULT_SETTINGS, fontSize: 22 })
    intents.update({ tabSize: 4 })
    expect(settings()).toMatchObject({ fontSize: 22, tabSize: 4 })
  })
})

describe('the theme of the first start', () => {
  it('is Classic Dark on a new install, and stays that', () => {
    const { intents, repository } = setup(null)
    intents.start()
    expect(settings()).toEqual({ ...DEFAULT_SETTINGS, theme: 'classic-dark' })
    expect(repository.store).toHaveBeenCalledExactlyOnceWith(settings())
  })

  it.each([
    ['nothing was ever changed', null],
    ['other settings were', { fontSize: 18 }],
  ])('is WolfRose Dark for whoever knows the app like that, if %s', (_name, saved) => {
    const { intents, repository } = setup(saved, { usedBefore: true })
    intents.start()
    expect(settings()).toEqual({ ...DEFAULT_SETTINGS, ...saved, theme: 'wolfrose-dark' })
    expect(repository.store).toHaveBeenCalledExactlyOnceWith(settings())
  })

  it.each([false, true])('is only chosen once (used before: %s)', (usedBefore) => {
    const first = setup(null, { usedBefore })
    first.intents.start()
    const chosen = settings().theme
    // By the second start, every install has been used before.
    const second = setup(first.repository.load(), { usedBefore: true })
    second.intents.start()
    expect(settings().theme).toBe(chosen)
    expect(second.repository.store).not.toHaveBeenCalled()
  })

  it('is never that if one was chosen', () => {
    const { intents, repository } = setup({ theme: 'classic-light' }, { usedBefore: true })
    intents.start()
    expect(settings().theme).toBe('classic-light')
    expect(repository.store).not.toHaveBeenCalled()
  })
})

describe('themes', () => {
  it('tells main the background, at the start and when it changes', () => {
    const { intents, repository, changeElsewhere } = setup()
    intents.start()
    expect(repository.setBackground).toHaveBeenCalledExactlyOnceWith('#1e1e1e')
    intents.update({ fontSize: 20 })
    expect(repository.setBackground).toHaveBeenCalledOnce()
    intents.update({ theme: 'wolfrose-dark' })
    expect(repository.setBackground).toHaveBeenLastCalledWith('#1d0f14')
    changeElsewhere({ theme: 'classic-light' })
    expect(repository.setBackground).toHaveBeenLastCalledWith('#ffffff')
  })

  it('imports a file, and shows it', async () => {
    const { intents, repository } = setup()
    expect(await intents.importTheme(fileOf(themeFile({ name: 'Rose' })))).toBeNull()
    expect(settings().theme).toBe('own-1')
    expect(settings().themes).toMatchObject([
      { id: 'own-1', name: 'Rose', dark: true, colors: { background: '#102030' } },
    ])
    expect(repository.store).toHaveBeenCalledExactlyOnceWith(settings())
  })

  it('calls a theme without a name like its file', async () => {
    const { intents } = setup()
    await intents.importTheme(fileOf(themeFile(), 'my-rose-color-theme.json'))
    await intents.importTheme(fileOf(themeFile(), 'Other.jsonc'))
    expect(settings().themes.map(({ name }) => name)).toEqual(['my-rose', 'Other'])
  })

  it('replaces the one of the same name, which its author may have changed', async () => {
    const { intents } = setup()
    await intents.importTheme(fileOf(themeFile({ name: 'Rose' })))
    await intents.importTheme(fileOf(themeFile({ name: 'Other' })))
    const colors = { 'editor.background': '#fafafa' }
    await intents.importTheme(fileOf(themeFile({ name: 'Rose', colors })))
    expect(settings().themes.map(({ id, name }) => [id, name])).toEqual([
      ['own-2', 'Other'],
      ['own-3', 'Rose'], // another id: what was drawn in the old colors must not come back
    ])
    expect(settings().theme).toBe('own-3')
  })

  it('leaves everything as it is if the file is no good', async () => {
    const { intents, repository } = setup()
    const before = settings()
    await expect(intents.importTheme(fileOf('{'))).rejects.toThrow('not a VS Code color theme')
    await expect(intents.importTheme(fileOf(themeFile({ include: './a.json' })))).rejects.toThrow(
      'another file',
    )
    expect(settings()).toBe(before)
    expect(repository.store).not.toHaveBeenCalled()
  })

  it('does not even read a file that is too large', async () => {
    const { intents } = setup()
    const text = vi.fn(async () => themeFile())
    const file = { name: 'a.json', size: MAX_THEME_BYTES + 1, text }
    await expect(intents.importTheme(file)).rejects.toThrow('too large')
    expect(text).not.toHaveBeenCalled()
  })

  it('has room for so many', async () => {
    const themes = Array.from({ length: MAX_THEMES }, (_, index) => ownTheme(`T${index}`))
    const { intents } = setup({ theme: 'T0', themes })
    intents.start()
    await expect(intents.importTheme(fileOf(themeFile({ name: 'X' })))).rejects.toThrow('Remove')
    await intents.importTheme(fileOf(themeFile({ name: 'T7' })))
    expect(settings().themes).toHaveLength(MAX_THEMES)
  })

  it('lists those installed in VS Code, and none if that fails', async () => {
    const { intents, repository } = setup()
    const listed = () => useInstalledThemes.getState().state.themes
    await intents.findInstalled()
    expect(listed()).toEqual([{ id: '0123456789abcdef', name: 'Rose' }])
    repository.installedThemes.mockRejectedValueOnce(new Error('no'))
    await intents.findInstalled()
    expect(listed()).toEqual([])
  })

  it('adds one of those', async () => {
    const { intents, repository } = setup()
    expect(await intents.addInstalled('0123456789abcdef')).toBeNull()
    expect(repository.readInstalledTheme).toHaveBeenCalledExactlyOnceWith('0123456789abcdef')
    expect(settings()).toMatchObject({ theme: 'own-1', themes: [{ id: 'own-1', name: 'Rose' }] })
  })

  it('removes an added one, and goes back to Classic Dark if that was shown', () => {
    const { intents } = setup({ theme: 'a', themes: [ownTheme('a'), ownTheme('b')] })
    intents.start()
    intents.removeTheme('b')
    expect(settings()).toMatchObject({ theme: 'a', themes: [{ id: 'a' }] })
    intents.removeTheme('a')
    expect(settings()).toMatchObject({ theme: 'classic-dark', themes: [] })
  })
})
