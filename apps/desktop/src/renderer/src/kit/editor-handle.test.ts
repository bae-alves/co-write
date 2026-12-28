// @vitest-environment jsdom
import { EditorSelection, EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it } from 'vitest'
import { editorExtensions } from './codemirror'
import { createEditorHandle } from './editor-handle'
import { DEFAULT_SETTINGS } from './settings'

let view: EditorView

function open(doc: string, extra: Extension = [], endUndoStep?: () => void) {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: [editorExtensions('markdown', DEFAULT_SETTINGS), extra],
    }),
  })
  return createEditorHandle(view, endUndoStep)
}

afterEach(() => {
  view.destroy()
  document.body.replaceChildren()
})

describe('editor handle', () => {
  it('puts the cursor on a line without taking the focus or scrolling', () => {
    const scrolls: boolean[] = []
    const handle = open(
      'one\ntwo\nthree',
      EditorView.updateListener.of((update) =>
        update.transactions.forEach((transaction) => scrolls.push(transaction.scrollIntoView)),
      ),
    )
    view.dispatch({ selection: { anchor: 1, head: 3 } })
    handle.placeCursor(3)
    expect(handle.position()).toEqual({ line: 3, col: 1, cursors: 1, selected: 0 })
    expect(view.hasFocus).toBe(false)
    expect(scrolls).toEqual([false, false])
    handle.placeCursor(99) // the text may be shorter by now
    expect(handle.position().line).toBe(3)
  })

  it('reports where the main cursor is, counting from 1', () => {
    const handle = open('one\ntwo')
    expect(handle.position()).toEqual({ line: 1, col: 1, cursors: 1, selected: 0 })
    view.dispatch({ selection: { anchor: 6 } })
    expect(handle.position()).toEqual({ line: 2, col: 3, cursors: 1, selected: 0 })
  })

  it('formats as an undo step of its own', () => {
    const steps: string[] = []
    const handle = open('word', [], () => void steps.push(handle.text()))
    view.dispatch({ selection: { anchor: 0, head: 4 } })
    handle.run('bold')
    expect(steps).toEqual(['word', '**word**'])
    expect(view.hasFocus).toBe(true)
    handle.run('find')
    expect(steps).toHaveLength(2)
  })

  describe('toggling a task', () => {
    const markdown = 'intro\n- [ ] one\n- [x] two'

    it('ticks and unticks, leaving the cursor and the rest alone', () => {
      const handle = open(markdown)
      view.dispatch({ selection: { anchor: 3 } })
      expect(handle.toggleTask(2, '- [ ] one')).toBe(true)
      expect(handle.toggleTask(3, '- [x] two')).toBe(true)
      expect(handle.text()).toBe('intro\n- [x] one\n- [ ] two')
      expect(handle.position()).toMatchObject({ line: 1, col: 4 })
    })

    it('changes nothing when the line is not the one that was clicked any more', () => {
      const handle = open(markdown)
      view.dispatch({ changes: { from: 0, insert: '- [ ] zero\n' } })
      expect(handle.toggleTask(3, '- [x] two')).toBe(false)
      expect(handle.toggleTask(99, '- [ ] one')).toBe(false)
      expect(handle.toggleTask(2, 'intro')).toBe(false)
      expect(handle.text()).toBe('- [ ] zero\n' + markdown)
    })

    it('changes nothing in a read-only document', () => {
      const handle = open(markdown, EditorState.readOnly.of(true))
      expect(handle.toggleTask(2, '- [ ] one')).toBe(false)
      expect(handle.text()).toBe(markdown)
    })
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
