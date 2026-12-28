import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorSelection, EditorState } from '@codemirror/state'
import { formulaSyntax } from './formula-syntax'
import type { Format } from './markdown-syntax'

/** For tests: a Markdown editor state from text where `¦` is a cursor and `‹…›` a selection. */
export function markedState(marked: string): EditorState {
  const ranges = []
  let doc = ''
  let from = 0
  for (const char of marked) {
    if (char === '¦') ranges.push(EditorSelection.cursor(doc.length))
    else if (char === '‹') from = doc.length
    else if (char === '›') ranges.push(EditorSelection.range(from, doc.length))
    else doc += char
  }
  return EditorState.create({
    doc,
    selection: EditorSelection.create(ranges.length > 0 ? ranges : [EditorSelection.cursor(0)]),
    extensions: [
      markdown({ base: markdownLanguage, extensions: formulaSyntax }),
      EditorState.allowMultipleSelections.of(true),
    ],
  })
}

/** The reverse of `markedState`. */
export function marked(state: EditorState): string {
  let text = state.doc.toString()
  for (const { from, to, empty } of [...state.selection.ranges].reverse()) {
    text = empty
      ? `${text.slice(0, from)}¦${text.slice(from)}`
      : `${text.slice(0, from)}‹${text.slice(from, to)}›${text.slice(to)}`
  }
  return text
}

/** What `format` makes of a marked text; null if it doesn't apply. */
export function formatted(format: Format, text: string): string | null {
  const state = markedState(text)
  const spec = format(state)
  return spec && marked(state.update(spec).state)
}
