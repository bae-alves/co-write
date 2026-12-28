import { language } from '@codemirror/language'
import { Prec, type Extension } from '@codemirror/state'
import { keymap, type Command } from '@codemirror/view'
import { FORMAT_COMMANDS, type FormatCommand } from '@co-write/shared'
import {
  addRule,
  setHeading,
  toggleCodeBlock,
  toggleList,
  toggleMathBlock,
  toggleQuote,
  toggleTasksDone,
} from './markdown-blocks'
import { insertImage, insertLink } from './markdown-links'
import { toggleMark } from './markdown-marks'
import type { Format } from './markdown-syntax'
import { formatTable, insertTable } from './markdown-tables'

const FORMATS: Readonly<Record<FormatCommand, Format>> = {
  bold: toggleMark('strong'),
  italic: toggleMark('emphasis'),
  strikethrough: toggleMark('strikethrough'),
  'inline-code': toggleMark('code'),
  link: insertLink,
  image: insertImage,
  table: insertTable,
  'code-block': toggleCodeBlock,
  'math-block': toggleMathBlock,
  rule: addRule,
  'heading-1': setHeading(1),
  'heading-2': setHeading(2),
  'heading-3': setHeading(3),
  'heading-4': setHeading(4),
  'heading-5': setHeading(5),
  'heading-6': setHeading(6),
  paragraph: setHeading(0),
  quote: toggleQuote,
  'bullet-list': toggleList('bullet'),
  'numbered-list': toggleList('ordered'),
  'task-list': toggleList('task'),
  'toggle-task-done': toggleTasksDone,
  'format-table': formatTable,
}

export const isFormat = (command: string): command is FormatCommand => command in FORMATS

/** Formats the selection, in Markdown that may be edited. */
export const runFormat =
  (command: FormatCommand): Command =>
  (view) => {
    const { state } = view
    if (!state.readOnly && state.facet(language)?.name === 'markdown') {
      const spec = FORMATS[command](state)
      if (spec) view.dispatch(spec)
    }
    return true
  }

/** `Ctrl+Shift+X`, as menus write it, in the words of the editor. */
const editorKey = (accelerator: string): string =>
  accelerator.replaceAll('+', '-').replace(/[A-Z]$/, (letter) => letter.toLowerCase())

/** The shortcuts the Format menu shows. The browser gets none of them: it has its own idea of bold. */
export const formatKeys = (run: (command: FormatCommand) => void): Extension =>
  Prec.high(
    keymap.of(
      FORMAT_COMMANDS.flatMap(({ id, accelerator }) =>
        accelerator
          ? [
              {
                key: editorKey(accelerator),
                run: () => {
                  run(id)
                  return true
                },
              },
            ]
          : [],
      ),
    ),
  )
