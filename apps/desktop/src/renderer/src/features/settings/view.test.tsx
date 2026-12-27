// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '@/kit/settings'

const update = vi.hoisted(() => vi.fn())
vi.mock('./intent', () => ({ settingsIntents: { update } }))

import { useSettings } from './model'
import { SettingsFields } from './view'

function show(settings: Partial<Settings> = {}) {
  useSettings.setState(useSettings.getInitialState(), true)
  useSettings.getState().go({ tag: 'ready', settings: { ...DEFAULT_SETTINGS, ...settings } })
  render(<SettingsFields />)
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })

beforeEach(() => update.mockClear())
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
    ['Indent with spaces', 'insertSpaces'],
  ] as const)('switches “%s”', (label, key) => {
    show({ [key]: true })
    const checkbox = screen.getByRole<HTMLInputElement>('checkbox', { name: label })
    expect(checkbox.checked).toBe(true)
    fireEvent.click(checkbox)
    expect(update).toHaveBeenCalledExactlyOnceWith({ [key]: false })
  })
})
