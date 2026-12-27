import { EditorView, type BlockInfo } from '@codemirror/view'

/** The source lines a block on screen stands for: one, or several when they are folded. */
function linesOf(view: EditorView, { from, to }: BlockInfo) {
  const first = view.state.doc.lineAt(from).number
  return { first, count: view.state.doc.lineAt(to).number - first + 1 }
}

/** The source line at the top of the editor; 12.5 is halfway down line 12. */
export function topLine(view: EditorView): number {
  const height = Math.max(0, view.scrollDOM.scrollTop - view.documentPadding.top)
  const block = view.lineBlockAtHeight(height)
  const { first, count } = linesOf(view, block)
  return first + Math.min((height - block.top) / block.height, 1) * count
}

/** Scrolls so that `topLine` is `line`, leaving the cursor and the focus alone. */
export function scrollToLine(view: EditorView, line: number): void {
  const { doc } = view.state
  if (line <= 1) {
    view.scrollDOM.scrollTop = 0
    return
  }
  const block = view.lineBlockAt(doc.line(Math.min(Math.floor(line), doc.lines)).from)
  const { first, count } = linesOf(view, block)
  const share = Math.min((line - first) / count, 1)
  // Not by setting scrollTop: lines that were never on screen only have an estimated height.
  view.dispatch({
    effects: EditorView.scrollIntoView(block.from, { y: 'start', yMargin: -share * block.height }),
  })
}
