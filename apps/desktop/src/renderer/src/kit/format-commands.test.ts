// @vitest-environment jsdom
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, runScopeHandlers } from '@codemirror/view'
import { FORMAT_COMMANDS, type FormatCommand, type TextKind } from '@co-write/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { editorExtensions } from './codemirror'
import { formatKeys, runFormat } from './format-commands'
import { DEFAULT_SETTINGS } from './settings'

let view: EditorView

function open(doc: string, extra: Extension = [], kind: TextKind = 'markdown') {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor: 0, head: doc.length },
      extensions: [editorExtensions(kind, DEFAULT_SETTINGS), extra],
    }),
  })
}

const text = () => view.state.doc.toString()

beforeEach(() => open('a'))
afterEach(() => {
  view.destroy()
  document.body.replaceChildren()
})

describe('runFormat', () => {
  it.each<[FormatCommand, string]>([
    ['bold', '**a**'],
    ['italic', '*a*'],
    ['strikethrough', '~~a~~'],
    ['inline-code', '`a`'],
    ['link', '[a]()'],
    ['image', '![a]()'],
    ['heading-1', '# a'],
    ['heading-2', '## a'],
    ['heading-3', '### a'],
    ['heading-4', '#### a'],
    ['heading-5', '##### a'],
    ['heading-6', '###### a'],
    ['bullet-list', '- a'],
    ['numbered-list', '1. a'],
    ['task-list', '- [ ] a'],
    ['quote', '> a'],
    ['code-block', '```\na\n```'],
    ['math-block', '$$\na\n$$'],
    ['rule', 'a\n\n---\n'],
  ])('%s', (command, expected) => {
    expect(runFormat(command)(view)).toBe(true)
    expect(text()).toBe(expected)
  })

  it('does the ones that need something to be there', () => {
    view.dispatch({ changes: { from: 0, to: 1, insert: '## - [ ] a' } })
    runFormat('paragraph')(view)
    expect(text()).toBe('- [ ] a')
    runFormat('toggle-task-done')(view)
    expect(text()).toBe('- [x] a')
    view.dispatch({ changes: { from: 0, to: text().length, insert: '|a|\n|-|' } })
    runFormat('format-table')(view)
    expect(text()).toBe('| a   |\n| --- |')
    runFormat('table')(view)
    expect(text()).toContain('Column 1')
  })

  it('takes the key even where there is nothing to do, so the browser does not', () => {
    view.dispatch({ changes: { from: 0, to: 1, insert: '' } })
    expect(runFormat('format-table')(view)).toBe(true)
    expect(text()).toBe('')
  })

  it.each([
    ['a read-only document', EditorState.readOnly.of(true), 'markdown'],
    ['another kind of text', [], 'svg'],
  ] as const)('changes nothing in %s', (_name, extra, kind) => {
    view.destroy()
    open('a', extra, kind)
    for (const { id } of FORMAT_COMMANDS) runFormat(id)(view)
    expect(text()).toBe('a')
  })
})

describe('formatKeys', () => {
  const press = (key: string, keyCode: number, modifiers: KeyboardEventInit = {}) => {
    const init = { key, keyCode, ctrlKey: true, cancelable: true, ...modifiers }
    return runScopeHandlers(view, new KeyboardEvent('keydown', init as KeyboardEventInit), 'editor')
  }

  it('runs the format whose shortcut the menu shows, before the editor’s own keys', () => {
    view.destroy()
    const run = vi.fn()
    open('one *two*', formatKeys(run))
    // CodeMirror's own Ctrl+I would select more here.
    view.dispatch({ selection: { anchor: 6 } })
    const shift = { shiftKey: true }
    expect(press('b', 66)).toBe(true)
    press('i', 73)
    press('X', 88, shift)
    press('e', 69)
    press('k', 75)
    press('1', 49)
    press('0', 48)
    press('*', 56, shift)
    press('&', 55, shift)
    press('>', 190, shift)
    expect(run.mock.calls.flat()).toEqual([
      'bold',
      'italic',
      'strikethrough',
      'inline-code',
      'link',
      'heading-1',
      'paragraph',
      'bullet-list',
      'numbered-list',
      'quote',
    ])
    press('B', 66, shift)
    expect(run).toHaveBeenCalledTimes(10)
    expect(text()).toBe('one *two*')
    expect(view.state.selection.main.empty).toBe(true)
  })
})
