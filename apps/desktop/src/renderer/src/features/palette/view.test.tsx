// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { paletteIntents } from './intent'
import { usePalette } from './model'
import { PaletteDialog } from './view'

vi.mock('@/features/commands/intent', () => ({
  commandIntents: { applies: (id: string) => id !== 'save', dispatch: vi.fn() },
}))

beforeEach(() => {
  usePalette.setState(usePalette.getInitialState(), true)
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

const option = (name: string | RegExp) => screen.getByRole('option', { name })

it('lists the commands afresh whenever it comes up, with their menu and shortcut', () => {
  paletteIntents.search('nothing like it')
  render(<PaletteDialog onClose={() => {}} />)
  expect(screen.getByRole<HTMLInputElement>('combobox', { name: 'Command' }).value).toBe('')
  expect(option(/^New File…/).textContent).toBe('New File…FileCtrl+N')
  expect(option(/^New File…/).querySelector('kbd')!.textContent).toBe('Ctrl+N')
  expect(option(/^Print…/).querySelector('kbd')).toBeNull()
})

it('greys out what does not apply', () => {
  render(<PaletteDialog onClose={() => {}} />)
  expect(option(/^Save ?File/).getAttribute('aria-disabled')).toBe('true')
  expect(option(/^New File…/).getAttribute('aria-disabled')).toBeNull()
})

it('filters while typing, and runs what is chosen', () => {
  const choose = vi.spyOn(paletteIntents, 'choose').mockReturnValue()
  render(<PaletteDialog onClose={() => {}} />)
  const field = screen.getByRole('combobox')
  fireEvent.change(field, { target: { value: 'outl' } })
  expect(screen.getAllByRole('option')[0]!.textContent).toMatch(/^Outline/)
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(choose).toHaveBeenCalledExactlyOnceWith(undefined)
  fireEvent.click(screen.getAllByRole('option')[0]!)
  expect(choose).toHaveBeenLastCalledWith(0)
  fireEvent.change(field, { target: { value: 'zzz' } })
  expect(screen.getByText('No such command.')).toBeTruthy()
})
