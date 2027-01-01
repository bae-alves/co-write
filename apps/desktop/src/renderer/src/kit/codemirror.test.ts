// @vitest-environment jsdom
import { history, undo } from '@codemirror/commands'
import { foldedRanges, foldEffect, indentUnit, language, syntaxTree } from '@codemirror/language'
import { searchPanelOpen } from '@codemirror/search'
import { EditorSelection, EditorState, StateEffect } from '@codemirror/state'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import type { TextKind } from '@co-write/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { applyEditorSettings, colorFile, editorExtensions } from './codemirror'
import { DEFAULT_SETTINGS, type Settings } from './settings'

let view: EditorView

/** An editor holding `text`, where each `|` marks a cursor. */
function open(text: string, settings: Partial<Settings> = {}, kind: TextKind = 'markdown') {
  const parts = text.split('|')
  const cursors = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('').length)
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: parts.join(''),
      extensions: editorExtensions(kind, { ...DEFAULT_SETTINGS, ...settings }),
    }),
  })
  if (cursors.length > 0) {
    view.dispatch({
      selection: EditorSelection.create(cursors.map((at) => EditorSelection.cursor(at))),
    })
  }
  return view
}

/** The text with `|` at every cursor. */
function shown(): string {
  let text = view.state.doc.toString()
  for (const range of [...view.state.selection.ranges].reverse()) {
    text = `${text.slice(0, range.head)}|${text.slice(range.head)}`
  }
  return text
}

/** Types like a keyboard would: input handlers first, plain insertion otherwise. */
function type(text: string) {
  for (const char of text) {
    const { from, to } = view.state.selection.main
    const insert = () => view.state.update(view.state.replaceSelection(char))
    const handled = view.state
      .facet(EditorView.inputHandler)
      .some((handler) => handler(view, from, to, char, insert))
    if (!handled) view.dispatch(insert())
  }
}

function press(key: string, keyCode: number, modifiers: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, keyCode, ...modifiers } as KeyboardEventInit)
  return runScopeHandlers(view, event, 'editor')
}

afterEach(() => {
  view.destroy()
  document.body.replaceChildren()
})

describe('editing', () => {
  it('keeps several cursors and types at all of them', () => {
    open('a|\nb|')
    type('!')
    expect(shown()).toBe('a!|\nb!|')
  })

  it('selects the next occurrence with Ctrl+D', () => {
    open('cat cat cat')
    view.dispatch({ selection: { anchor: 0, head: 3 } })
    press('d', 68, { ctrlKey: true })
    expect(view.state.selection.ranges.map((r) => r.from)).toEqual([0, 4])
  })

  it('shows invisible characters', () => {
    open('a\u200bb')
    expect(view.dom.querySelector('.cm-specialChar')).not.toBeNull()
  })

  it('has a fold gutter', () => {
    open('# a\n\ntext')
    expect(view.dom.querySelector('.cm-foldGutter')).not.toBeNull()
  })
})

it('makes a link of the selection when an address is pasted over it', () => {
  open('see docs')
  view.dispatch({ selection: { anchor: 4, head: 8 } })
  const event = new Event('paste', { bubbles: true, cancelable: true })
  const clipboardData = { files: [], items: [], getData: () => 'https://a.b/c' }
  view.contentDOM.dispatchEvent(Object.assign(event, { clipboardData }))
  expect(view.state.doc.toString()).toBe('see [docs](https://a.b/c)')
})

it('takes `$$` lines for a formula, as the preview does', () => {
  open('$$\na *b* c\n$$')
  expect(syntaxTree(view.state).topNode.firstChild?.name).toBe('Formula')
})

describe('closing brackets', () => {
  it.each(['()', '[]', '{}', '""', '**', '__', '``'])('closes %s', (pair) => {
    open('|')
    type(pair[0]!)
    expect(shown()).toBe(`${pair[0]}|${pair[1]}`)
  })

  it('types over a closer it added', () => {
    open('|')
    type('*a*')
    expect(shown()).toBe('*a*|')
  })

  it('leaves apostrophes alone in prose', () => {
    open('the |')
    type("'90s")
    expect(shown()).toBe("the '90s|")
  })

  it('wraps a selection', () => {
    open('word')
    view.dispatch({ selection: { anchor: 0, head: 4 } })
    type('*')
    expect(view.state.doc.toString()).toBe('*word*')
  })

  it.each([
    ['a bullet', '|', '* item', '* item|'],
    ['a product', '2 |', '* 3', '2 * 3|'],
    ['an underscore', 'a |', '_ b', 'a _ b|'],
  ])('leaves no stray closer behind %s', (_name, start, typed, expected) => {
    open(start)
    type(typed)
    expect(shown()).toBe(expected)
  })

  it('leaves no stray closer at any of several cursors', () => {
    open('|\n|')
    type('* ')
    expect(shown()).toBe('* |\n* |')
  })

  it('only drops a closer when every cursor sits in an empty pair', () => {
    open('*|*\nx|')
    type(' ')
    expect(shown()).toBe('* |*\nx |')
  })

  it.each([
    ['between other brackets', '(|)', '( |)'],
    ['inside strong markup', '**|**', '** |**'],
    ['before a pair', ' |**', '  |**'],
    ['behind a pair', '**| ', '** | '],
    ['behind a lone star', '*|', '* |'],
    ['between different markers', '*|_', '* |_'],
  ])('types a plain space %s', (_name, start, expected) => {
    open(start)
    type(' ')
    expect(shown()).toBe(expected)
  })
})

describe('search', () => {
  it('goes to a line with Ctrl+G', () => {
    open('a\nb')
    expect(press('g', 71, { ctrlKey: true })).toBe(true)
    expect(view.dom.querySelector('.cm-goto-line')).not.toBeNull()
  })

  it('opens find with Ctrl+F and replace with Ctrl+H', () => {
    open('a')
    press('f', 70, { ctrlKey: true })
    expect(searchPanelOpen(view.state)).toBe(true)
    press('h', 72, { ctrlKey: true })
    expect(document.activeElement?.getAttribute('name')).toBe('replace')
  })

  it('opens replace straight away with Ctrl+H', () => {
    open('a')
    press('h', 72, { ctrlKey: true })
    expect(document.activeElement?.getAttribute('name')).toBe('replace')
  })

  it('falls back to find when the document is read-only', () => {
    open('a')
    view.destroy()
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc: 'a',
        extensions: [editorExtensions('markdown', DEFAULT_SETTINGS), EditorState.readOnly.of(true)],
      }),
    })
    press('h', 72, { ctrlKey: true })
    expect(document.activeElement?.getAttribute('name')).toBe('search')
  })
})

describe('settings', () => {
  const lineNumbers = () => view.dom.querySelector('.cm-lineNumbers')
  const wraps = () => view.contentDOM.classList.contains('cm-lineWrapping')

  it('starts with the settings it is given', () => {
    open('a', { fontSize: 20, tabSize: 4, wrap: false, lineNumbers: false, spellcheck: false })
    expect(view.dom.style.fontSize).toBe('20px')
    expect(view.state.tabSize).toBe(4)
    expect(view.state.facet(indentUnit)).toBe('    ')
    expect(wraps()).toBe(false)
    expect(lineNumbers()).toBeNull()
    expect(view.contentDOM.getAttribute('spellcheck')).toBe('false')
  })

  it('applies changed settings without losing the text or the cursors', () => {
    open('one|\ntwo|')
    expect(wraps()).toBe(true)
    expect(lineNumbers()).not.toBeNull()
    expect(view.contentDOM.getAttribute('spellcheck')).toBe('true')
    applyEditorSettings(view, {
      ...DEFAULT_SETTINGS,
      fontSize: 18,
      wrap: false,
      lineNumbers: false,
      spellcheck: false,
    })
    expect(view.dom.style.fontSize).toBe('18px')
    expect(wraps()).toBe(false)
    expect(lineNumbers()).toBeNull()
    expect(view.contentDOM.getAttribute('spellcheck')).toBe('false')
    expect(shown()).toBe('one|\ntwo|')
  })

  it('indents with a tab when spaces are turned off', () => {
    open('|a', { insertSpaces: false, tabSize: 4 })
    press('Tab', 9)
    expect(view.state.doc.toString()).toBe('\ta')
  })

  it('indents by the tab size with spaces', () => {
    open('|a', { tabSize: 3 })
    press('Tab', 9)
    expect(view.state.doc.toString()).toBe('   a')
  })
})

describe('the theme', () => {
  const withTheme = (theme: string): Settings => ({ ...DEFAULT_SETTINGS, theme })
  const isDark = () => view.state.facet(EditorView.darkTheme)

  it('says whether the editor is dark, for what it styles by itself', () => {
    open('a', { theme: 'classic-light' })
    expect(isDark()).toBe(false)
    applyEditorSettings(view, withTheme('wolfrose-dark'))
    expect(isDark()).toBe(true)
  })

  it('changes without losing the text, the cursors, the folds or the history', () => {
    open('# a|\n\ntext\n\n# b|')
    view.dispatch({ effects: StateEffect.appendConfig.of(history()) })
    type('!')
    view.dispatch({ effects: foldEffect.of({ from: 4, to: 10 }) })
    applyEditorSettings(view, withTheme('wolfrose-light'))
    expect(shown()).toBe('# a!|\n\ntext\n\n# b!|')
    expect(foldedRanges(view.state).size).toBe(1)
    undo(view)
    expect(shown()).toBe('# a|\n\ntext\n\n# b|')
  })
})

describe('a diagram file', () => {
  it.each(['mermaid', 'plantuml'] as const)('is plain text (%s)', (kind) => {
    open('A |-- B', { spellcheck: true }, kind)
    expect(view.state.facet(language)).toBeNull()
    expect(view.contentDOM.getAttribute('spellcheck')).toBe('false')
    type('*')
    expect(shown()).toBe('A *|-- B')
  })
})

describe('an SVG file', () => {
  it('is edited as XML', () => {
    open('<svg>|</svg>', {}, 'svg')
    expect(view.state.facet(language)?.name).toBe('xml')
    type('*')
    expect(shown()).toBe('<svg>*|</svg>')
  })

  it('is never spellchecked', () => {
    open('<svg/>', { spellcheck: true }, 'svg')
    expect(view.contentDOM.getAttribute('spellcheck')).toBe('false')
    applyEditorSettings(view, { ...DEFAULT_SETTINGS, spellcheck: true })
    expect(view.contentDOM.getAttribute('spellcheck')).toBe('false')
  })
})

describe('a text file', () => {
  const spellcheck = () => view.contentDOM.getAttribute('spellcheck')

  it('gets the language its name says, which is not checked for spelling', async () => {
    open('{"a": [1]}', { spellcheck: true }, 'text')
    expect(view.state.facet(language)).toBeNull()
    await colorFile(view, 'data.json')
    expect(view.state.facet(language)?.name).toBe('json')
    expect(spellcheck()).toBe('false')
  })

  it.each(['notes.txt', 'notes.text', 'LICENSE'])('is plain if its name is %s', async (name) => {
    open('Hello', { spellcheck: true }, 'text')
    await colorFile(view, name)
    expect(view.state.facet(language)).toBeNull()
    expect(spellcheck()).toBe('true')
  })

  it('does not write Markdown', () => {
    open('|', {}, 'text')
    type('*')
    expect(shown()).toBe('*|')
  })
})

it('tells the control words of RTF from the text', () => {
  open("{\\rtf1 caf\\'e9 \\b bold\\par}", { spellcheck: true }, 'rtf')
  const names = new Set<string>()
  syntaxTree(view.state).iterate({ enter: ({ name }) => void names.add(name) })
  expect([...names].sort()).toEqual(['Document', 'bracket', 'keyword', 'string'])
  expect(view.contentDOM.getAttribute('spellcheck')).toBe('false')
})
