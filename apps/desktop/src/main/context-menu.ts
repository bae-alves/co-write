import { isExternalUrl } from '@co-write/shared'
import type { ContextMenuParams as ElectronParams, MenuItemConstructorOptions } from 'electron'
import { separated } from './menu'

type Item = MenuItemConstructorOptions

/** The part of Electron's `context-menu` event the menu depends on. */
export interface ContextMenuParams extends Pick<
  ElectronParams,
  | 'isEditable'
  | 'formControlType'
  | 'misspelledWord'
  | 'dictionarySuggestions'
  | 'linkURL'
  | 'selectionText'
> {
  readonly editFlags: Pick<
    ElectronParams['editFlags'],
    'canCut' | 'canCopy' | 'canPaste' | 'canSelectAll'
  >
}

export interface ContextMenuActions {
  replaceMisspelling(word: string): void
  addToDictionary(word: string): void
  openExternal(url: string): void
  copyText(text: string): void
}

/**
 * The right-click menu for what was clicked, with `formats` in the source editor, which is all in the
 * app that can be edited and isn't a form field. Empty when there is nothing to offer. */
export function contextMenuTemplate(
  params: ContextMenuParams,
  actions: ContextMenuActions,
  formats: Item[] = [],
): Item[] {
  const { isEditable, misspelledWord, dictionarySuggestions, linkURL, editFlags } = params

  const suggestions = dictionarySuggestions.map((word): Item => ({
    label: word,
    click: () => actions.replaceMisspelling(word),
  }))
  const spelling: Item[][] = misspelledWord
    ? [
        suggestions.length > 0 ? suggestions : [{ label: 'No suggestions', enabled: false }],
        [{ label: 'Add to Dictionary', click: () => actions.addToDictionary(misspelledWord) }],
      ]
    : []

  const link: Item[] = isExternalUrl(linkURL)
    ? [
        { label: 'Open Link', click: () => actions.openExternal(linkURL) },
        { label: 'Copy Link', click: () => actions.copyText(linkURL) },
      ]
    : []

  const editing: Item[][] = isEditable
    ? [
        [
          { role: 'cut', enabled: editFlags.canCut },
          { role: 'copy', enabled: editFlags.canCopy },
          { role: 'paste', enabled: editFlags.canPaste },
        ],
        formats.length > 0 && params.formControlType === 'none'
          ? [{ label: 'Format', submenu: formats }]
          : [],
        [{ role: 'selectAll', enabled: editFlags.canSelectAll }],
      ]
    : params.selectionText
      ? [[{ role: 'copy' }]]
      : []

  return separated([...spelling, link, ...editing])
}
