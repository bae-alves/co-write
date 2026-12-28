import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import {
  contextMenuTemplate,
  type ContextMenuActions,
  type ContextMenuParams,
} from './context-menu'

const flags = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true }

function build(
  params: Partial<ContextMenuParams> = {},
  formats: MenuItemConstructorOptions[] = [],
) {
  const actions = {
    replaceMisspelling: vi.fn(),
    addToDictionary: vi.fn(),
    openExternal: vi.fn(),
    copyText: vi.fn(),
  } satisfies ContextMenuActions
  const template = contextMenuTemplate(
    {
      isEditable: true,
      formControlType: 'none',
      misspelledWord: '',
      dictionarySuggestions: [],
      linkURL: '',
      selectionText: '',
      editFlags: flags,
      ...params,
    },
    actions,
    formats,
  )
  return { template, actions }
}

const names = (template: MenuItemConstructorOptions[]) =>
  template.map((item) => (item.type === 'separator' ? '|' : (item.role ?? item.label)))
const choose = (template: MenuItemConstructorOptions[], label: string) =>
  (template.find((item) => item.label === label)?.click as unknown as () => void)()

describe('contextMenuTemplate', () => {
  it('offers the usual editing items in an editable field', () => {
    expect(names(build().template)).toEqual(['cut', 'copy', 'paste', '|', 'selectAll'])
  })

  it('greys out what cannot be done right now', () => {
    const { template } = build({ editFlags: { ...flags, canCut: false, canPaste: false } })
    expect(template.find((item) => item.role === 'cut')?.enabled).toBe(false)
    expect(template.find((item) => item.role === 'copy')?.enabled).toBe(true)
    expect(template.find((item) => item.role === 'paste')?.enabled).toBe(false)
  })

  it('puts spelling suggestions first and replaces the word with the one chosen', () => {
    const { template, actions } = build({
      misspelledWord: 'helo',
      dictionarySuggestions: ['hello', 'help'],
    })
    expect(names(template).slice(0, 5)).toEqual(['hello', 'help', '|', 'Add to Dictionary', '|'])
    choose(template, 'help')
    expect(actions.replaceMisspelling).toHaveBeenCalledExactlyOnceWith('help')
    choose(template, 'Add to Dictionary')
    expect(actions.addToDictionary).toHaveBeenCalledExactlyOnceWith('helo')
  })

  it('says so when there is nothing to suggest', () => {
    const { template } = build({ misspelledWord: 'xqzt' })
    expect(template[0]).toMatchObject({ label: 'No suggestions', enabled: false })
    expect(names(template)).toContain('Add to Dictionary')
  })

  it('only copies outside editable fields, and only when something is selected', () => {
    expect(names(build({ isEditable: false, selectionText: 'x' }).template)).toEqual(['copy'])
    expect(build({ isEditable: false }).template).toEqual([])
  })

  it('offers the formats in a source that can be formatted, not in a field', () => {
    const formats = [{ label: 'Bold' }]
    const { template } = build({}, formats)
    expect(names(template)).toEqual(['cut', 'copy', 'paste', '|', 'Format', '|', 'selectAll'])
    expect(template.find((item) => item.label === 'Format')?.submenu).toEqual(formats)
    expect(names(build({ formControlType: 'input-text' }, formats).template)).not.toContain(
      'Format',
    )
    expect(names(build({ isEditable: false }, formats).template)).not.toContain('Format')
  })

  it.each(['https://example.org/a?b=1', 'http://example.org/', 'mailto:ana@example.org'])(
    'opens and copies the link %s',
    (linkURL) => {
      const { template, actions } = build({ isEditable: false, linkURL })
      expect(names(template)).toEqual(['Open Link', 'Copy Link'])
      choose(template, 'Open Link')
      expect(actions.openExternal).toHaveBeenCalledExactlyOnceWith(linkURL)
      choose(template, 'Copy Link')
      expect(actions.copyText).toHaveBeenCalledExactlyOnceWith(linkURL)
    },
  )

  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'app://co-write/notes.md', 'not a url'])(
    'offers nothing for the link %s',
    (linkURL) => {
      expect(build({ isEditable: false, linkURL }).template).toEqual([])
    },
  )
})
