// @vitest-environment jsdom
import { codeFolding, foldEffect } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { scrollToLine, topLine } from './source-scroll'

let view: EditorView

const open = (lines: number) =>
  (view = new EditorView({
    parent: document.body,
    doc: Array.from({ length: lines }, (_, i) => 'line ' + (i + 1)).join('\n'),
    extensions: codeFolding(),
  }))

afterEach(() => {
  vi.restoreAllMocks()
  view.destroy()
})

describe('source scroll', () => {
  it('reports the line at the top, and how far into it', () => {
    open(100)
    expect(topLine(view)).toBe(1)
    const { top, height } = view.lineBlockAt(view.state.doc.line(40).from)
    view.scrollDOM.scrollTop = top + view.documentPadding.top + height / 4
    expect(topLine(view)).toBeCloseTo(40.25)
  })

  /** What CodeMirror was asked to put at the top. jsdom has no layout, so it can't do it. */
  const asked = (line: number) => {
    const scroll = vi.spyOn(EditorView, 'scrollIntoView')
    vi.spyOn(view, 'dispatch').mockReturnValue()
    scrollToLine(view, line)
    expect(scroll).toHaveBeenCalledOnce()
    const [pos, options] = scroll.mock.calls[0] ?? []
    expect(options?.y).toBe('start')
    const { height } = view.lineBlockAt(Number(pos))
    return {
      line: view.state.doc.lineAt(Number(pos)).number,
      into: -(options?.yMargin ?? 0) / height,
    }
  }

  it.each([
    [2, 2, 0],
    [40, 40, 0],
    [40.5, 40, 0.5],
    [99.75, 99, 0.75],
    [500, 100, 1],
  ])('goes to line %d', (target, line, into) => {
    open(100)
    const result = asked(target)
    expect(result.line).toBe(line)
    expect(result.into).toBeCloseTo(into)
  })

  it('goes to the very top for the first line', () => {
    open(100)
    view.scrollDOM.scrollTop = 300
    scrollToLine(view, 1)
    expect(view.scrollDOM.scrollTop).toBe(0)
  })

  it('counts the lines folded into one', () => {
    open(100)
    const { doc } = view.state
    view.dispatch({ effects: foldEffect.of({ from: doc.line(10).to, to: doc.line(19).to }) })
    const { top, height } = view.lineBlockAt(doc.line(10).from)
    view.scrollDOM.scrollTop = top + view.documentPadding.top + height / 2
    expect(topLine(view)).toBeCloseTo(15)
    const result = asked(15)
    expect(result.line).toBe(10)
    expect(result.into).toBeCloseTo(0.5)
  })
})
