// @vitest-environment jsdom
import { EditorSelection, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { markdownEditorExtensions } from './codemirror'
import { createEditorHandle } from './editor-handle'
import { DEFAULT_SETTINGS } from './settings'

let view: EditorView

function open(doc: string) {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: markdownEditorExtensions(DEFAULT_SETTINGS),
    }),
  })
  return createEditorHandle(view)
}

afterEach(() => {
  view.destroy()
  document.body.replaceChildren()
})

describe('editor handle', () => {
  it('reports where the main cursor is, counting from 1', () => {
    const handle = open('one\ntwo')
    expect(handle.position()).toEqual({ line: 1, col: 1, cursors: 1, selected: 0 })
    view.dispatch({ selection: { anchor: 6 } })
    expect(handle.position()).toEqual({ line: 2, col: 3, cursors: 1, selected: 0 })
  })

  it('adds up what every cursor selects', () => {
    const handle = open('one\ntwo')
    view.dispatch({
      selection: EditorSelection.create(
        [EditorSelection.range(0, 3), EditorSelection.range(4, 6)],
        1,
      ),
    })
    expect(handle.position()).toEqual({ line: 2, col: 3, cursors: 2, selected: 5 })
  })

  it('returns the text', () => {
    expect(open('a\nb').text()).toBe('a\nb')
  })

  it('moves the cursor to a line', () => {
    const handle = open('one\ntwo\nthree')
    handle.revealLine(3)
    expect(handle.position()).toMatchObject({ line: 3, col: 1, selected: 0 })
  })

  it('selects a match on a line', () => {
    const handle = open('one\ntwo\nthree')
    handle.revealLine(3, { col: 2, length: 3 })
    const { from, to } = view.state.selection.main
    expect(view.state.sliceDoc(from, to)).toBe('hre')
  })

  it.each([
    [0, undefined, 1, 0],
    [-4, undefined, 1, 0],
    [99, undefined, 2, 0],
    [2, { col: 99, length: 5 }, 2, 0],
    [1, { col: 2, length: 99 }, 2, 6],
  ])('clamps line %i with match %j to the text', (line, match, atLine, selected) => {
    const handle = open('one\ntwo')
    handle.revealLine(line, match)
    expect(handle.position()).toMatchObject({ line: atLine, selected })
  })

  it('takes the focus', () => {
    const handle = open('a')
    handle.focus()
    expect(document.activeElement).toBe(view.contentDOM)
  })

  it.each([
    ['find', '.cm-search'],
    ['replace', '.cm-search'],
    ['go-to-line', '.cm-goto-line'],
  ] as const)('runs %s', (command, panel) => {
    open('a').run(command)
    expect(view.dom.querySelector(panel)).not.toBeNull()
  })
})
