import type { FormatCommand, MenuCommand } from '@co-write/shared'
import { gotoLine, openSearchPanel } from '@codemirror/search'
import { EditorView, type Command } from '@codemirror/view'
import { openReplacePanel } from './codemirror'
import { isFormat, runFormat } from './format-commands'
import { scrollToLine } from './source-scroll'
import { toggledBox } from './tasks'

/** Commands from the catalog that act on the editor itself. */
type PanelCommand = Extract<MenuCommand, 'find' | 'replace' | 'go-to-line'>
export type EditorCommand = PanelCommand | FormatCommand

const PANELS: Readonly<Record<PanelCommand, Command>> = {
  find: openSearchPanel,
  replace: openReplacePanel,
  'go-to-line': gotoLine,
}

/** Where to put the cursor in a document. */
export interface Place {
  /** Counting from 1, as `col`. */
  readonly line: number
  /** What to select on it. */
  readonly match?: { readonly col: number; readonly length: number }
}

export interface EditorPosition {
  /** Of the main cursor, counting from 1. */
  readonly line: number
  readonly col: number
  readonly cursors: number
  /** Characters selected by all cursors together. */
  readonly selected: number
}

/** All that the rest of the app may do with the open editor. */
export interface EditorHandle {
  run(command: EditorCommand): void
  /** Moves the cursor to `line` and scrolls it into view; with `match`, selects it. */
  revealLine(line: number, match?: Place['match']): void
  /** Moves the cursor to `line`, leaving focus and scroll position alone. */
  placeCursor(line: number): void
  /** Scrolls `line` (12.5: halfway down line 12) to the top, leaving cursor and focus alone. */
  scrollToLine(line: number): void
  /**
   * Ticks or unticks the task on `line`, if that line still reads `text` and may be edited.
   * False if nothing changed.
   */
  toggleTask(line: number, text: string): boolean
  focus(): void
  position(): EditorPosition
  text(): string
}

/** `endUndoStep`: what is done from here on is undone by itself. */
export function createEditorHandle(view: EditorView, endUndoStep = () => {}): EditorHandle {
  /** The nearest there is: the text may be shorter by now. */
  const lineAt = (number: number) => {
    const { doc } = view.state
    return doc.line(Math.min(Math.max(number, 1), doc.lines))
  }

  return {
    run: (command) => {
      view.focus()
      if (!isFormat(command)) {
        PANELS[command](view)
        return
      }
      endUndoStep()
      runFormat(command)(view)
      endUndoStep()
    },
    revealLine(number, match) {
      const { doc } = view.state
      const line = lineAt(number)
      const anchor = Math.min(line.from + (match ? match.col - 1 : 0), line.to)
      const head = Math.min(anchor + (match?.length ?? 0), doc.length)
      view.dispatch({
        selection: { anchor, head },
        effects: EditorView.scrollIntoView(anchor, { y: 'center' }),
      })
      view.focus()
    },
    placeCursor: (number) => view.dispatch({ selection: { anchor: lineAt(number).from } }),
    scrollToLine: (line) => scrollToLine(view, line),
    toggleTask(number, text) {
      const { doc, readOnly } = view.state
      if (readOnly || number > doc.lines) return false
      const line = doc.line(number)
      const box = line.text === text ? toggledBox(text) : null
      if (!box) return false
      const from = line.from + box.at
      view.dispatch({
        changes: { from, to: from + 1, insert: box.insert },
        userEvent: 'input.task',
      })
      return true
    },
    focus: () => view.focus(),
    position() {
      const { doc, selection } = view.state
      const line = doc.lineAt(selection.main.head)
      return {
        line: line.number,
        col: selection.main.head - line.from + 1,
        cursors: selection.ranges.length,
        selected: selection.ranges.reduce((sum, { from, to }) => sum + to - from, 0),
      }
    },
    text: () => view.state.doc.toString(),
  }
}
