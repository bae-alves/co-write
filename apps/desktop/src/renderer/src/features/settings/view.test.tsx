// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '@/kit/settings'
import { PRESETS, type Theme } from '@/kit/themes'

const intents = vi.hoisted(() => ({
  update: vi.fn(),
  toggleLanguage: vi.fn(),
  importTheme: vi.fn<(file: File) => Promise<null>>(async () => null),
  addInstalled: vi.fn<(id: string) => Promise<null>>(async () => null),
  removeTheme: vi.fn(),
  findInstalled: vi.fn(async () => {}),
}))
const { update, toggleLanguage, importTheme, addInstalled, removeTheme, findInstalled } = intents
vi.mock('./intent', () => ({ settingsIntents: intents }))
const { submitDialog } = vi.hoisted(() => ({
  submitDialog: vi.fn<(action: () => Promise<unknown>, options?: object) => Promise<void>>(
    async (action) => void action(),
  ),
}))
vi.mock('@/features/workbench/intent', () => ({ workbenchIntents: { submitDialog } }))

import { useInstalledThemes, useSettings } from './model'
import { SettingsFields, ThemeStyle } from './view'

function show(settings: Partial<Settings> = {}) {
  useSettings.setState(useSettings.getInitialState(), true)
  useSettings.getState().go({ tag: 'ready', settings: { ...DEFAULT_SETTINGS, ...settings } })
  render(<SettingsFields />)
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })

beforeEach(() => {
  vi.clearAllMocks()
  useInstalledThemes.setState(useInstalledThemes.getInitialState(), true)
})
afterEach(cleanup)

describe('SettingsFields', () => {
  it('steps the font size', () => {
    show({ fontSize: 14 })
    fireEvent.click(button('Increase font size'))
    expect(update).toHaveBeenLastCalledWith({ fontSize: 15 })
    fireEvent.click(button('Decrease font size'))
    expect(update).toHaveBeenLastCalledWith({ fontSize: 13 })
  })

  it('stops at the limits', () => {
    show({ fontSize: 32, tabSize: 1 })
    expect(button('Increase font size').disabled).toBe(true)
    expect(button('Decrease font size').disabled).toBe(false)
    expect(button('Decrease tab size').disabled).toBe(true)
  })

  it.each([
    ['Wrap long lines', 'wrap'],
    ['Line numbers', 'lineNumbers'],
    ['Check spelling', 'spellcheck'],
    ['Load remote images', 'remoteImages'],
    ['Indent with spaces', 'insertSpaces'],
  ] as const)('switches “%s”', (label, key) => {
    show({ [key]: true })
    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: label })
    expect(checkbox.checked).toBe(true)
    fireEvent.click(checkbox)
    expect(update).toHaveBeenCalledExactlyOnceWith({ [key]: false })
  })

  it('offers when to save without being asked', () => {
    show({ autoSave: 'delay' })
    const choice = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Save automatically' })
    expect(choice.value).toBe('delay')
    expect([...choice.options].map(({ value }) => value)).toEqual(['off', 'delay', 'blur'])
    fireEvent.change(choice, { target: { value: 'blur' } })
    expect(update).toHaveBeenCalledExactlyOnceWith({ autoSave: 'blur' })
  })

  it('offers the languages while spelling is checked', () => {
    show({ languages: ['pt-BR'] })
    const box = (name: RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name })
    expect(box(/Portuguese/).checked).toBe(true)
    expect(box(/United States/).checked).toBe(false)
    fireEvent.click(box(/United States/))
    expect(toggleLanguage).toHaveBeenCalledExactlyOnceWith('en-US')
    cleanup()
    show({ spellcheck: false })
    expect(screen.queryByRole('checkbox', { name: /Portuguese/ })).toBeNull()
  })
})

describe('the theme', () => {
  const own: Theme = { ...PRESETS[0]!, id: 'own', name: '<img src=x onerror=alert(1)>' }
  const choice = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Theme' })
  const groups = () =>
    [...choice().querySelectorAll('optgroup')].map(({ label, children }) => [
      label,
      [...children].map(({ textContent }) => textContent),
    ])

  it('is one of the presets', () => {
    show({ theme: 'wolfrose-dark' })
    expect(choice().selectedOptions[0]?.textContent).toBe('WolfRose Dark')
    expect(groups()).toEqual([
      ['Built in', ['Classic Dark', 'Classic Light', 'WolfRose Dark', 'WolfRose Light']],
    ])
    fireEvent.change(choice(), { target: { value: 'classic-light' } })
    expect(update).toHaveBeenCalledExactlyOnceWith({ theme: 'classic-light' })
  })

  it('is Classic Dark if the chosen one is gone', () => {
    show({ theme: 'gone' })
    expect(choice().value).toBe('classic-dark')
  })

  it('can be an added one, whose name is only a text', () => {
    show({ theme: 'own', themes: [own] })
    expect(choice().value).toBe('own')
    expect(groups()[1]).toEqual(['Added', [own.name]])
    expect(document.querySelector('img')).toBeNull()
  })

  it('looks for those installed in VS Code, and adds the one that is chosen', () => {
    show()
    expect(findInstalled).toHaveBeenCalledOnce()
    act(() =>
      useInstalledThemes
        .getState()
        .go({ tag: 'listed', themes: [{ id: '0123456789abcdef', name: 'Rose' }] }),
    )
    expect(groups()[1]).toEqual(['Installed in VS Code', ['Rose']])
    const option = within(choice()).getByRole<HTMLOptionElement>('option', { name: 'Rose' })
    fireEvent.change(choice(), { target: { value: option.value } })
    expect(addInstalled).toHaveBeenCalledExactlyOnceWith('0123456789abcdef')
    expect(submitDialog).toHaveBeenCalledWith(expect.any(Function), { keepOpen: true })
    expect(update).not.toHaveBeenCalled()
  })

  it('can be imported from a file, the same one again, too', () => {
    show()
    const input = screen.getByLabelText<HTMLInputElement>(/Import VS Code theme/)
    expect(input.accept).toBe('.json,.jsonc')
    const file = new File(['{}'], 'rose.json')
    for (let times = 1; times <= 2; times++) {
      fireEvent.change(input, { target: { files: [file] } })
      expect(importTheme).toHaveBeenCalledTimes(times)
      expect(input.value).toBe('') // or picking it again would not be a change
    }
    expect(importTheme).toHaveBeenLastCalledWith(file)
    expect(submitDialog).toHaveBeenCalledWith(expect.any(Function), { keepOpen: true })
    fireEvent.change(input, { target: { files: [] } })
    expect(importTheme).toHaveBeenCalledTimes(2)
  })

  it('can be removed if it was added', () => {
    show({ theme: 'classic-dark', themes: [own] })
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull()
    cleanup()
    show({ theme: 'own', themes: [own] })
    fireEvent.click(screen.getByRole('button', { name: /^Remove/ }))
    expect(removeTheme).toHaveBeenCalledExactlyOnceWith('own')
  })
})

describe('ThemeStyle', () => {
  it('colors the page like the theme, and follows it', () => {
    const background = () =>
      getComputedStyle(document.documentElement).getPropertyValue('--background')
    useSettings.setState(useSettings.getInitialState(), true)
    render(<ThemeStyle />)
    expect(background()).toBe('#1e1e1e')
    const settings = { ...DEFAULT_SETTINGS, theme: 'wolfrose-light' }
    act(() => useSettings.getState().go({ tag: 'ready', settings }))
    expect(background()).toBe('#f3e7ea')
    expect(getComputedStyle(document.documentElement).colorScheme).toBe('light')
  })
})
