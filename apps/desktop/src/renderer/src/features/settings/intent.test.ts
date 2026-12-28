import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@/kit/settings'
import { createSettingsIntents } from './intent'
import { useSettings } from './model'

function setup(saved: unknown = null) {
  let otherWindow: ((raw: unknown) => void) | null = null
  const repository = {
    load: vi.fn(() => saved),
    store: vi.fn(),
    checkSpelling: vi.fn(),
    allowRemoteImages: vi.fn(),
    onChange: vi.fn((listener: (raw: unknown) => void) => {
      otherWindow = listener
      return () => void (otherWindow = null)
    }),
  }
  const intents = createSettingsIntents({ model: useSettings, repository })
  return { intents, repository, changeElsewhere: (raw: unknown) => otherWindow?.(raw) }
}

const settings = () => useSettings.getState().state.settings

beforeEach(() => {
  useSettings.setState(useSettings.getInitialState(), true)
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
    const { intents, repository, changeElsewhere } = setup({ languages: ['pt-BR'] })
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
