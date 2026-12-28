import type { ChangeSpec, EditorState } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import { allIn, blocksBelow, edit, treeUpTo, type Format, type Span } from './markdown-syntax'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
/** Characters that take the room of two in a monospaced font: East Asian ones and emoji. */
const WIDE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\p{Emoji_Presentation}\uFE0F\u3000-\u303E\uFF01-\uFF60\uFFE0-\uFFE6]/u

function widthOf(text: string): number {
  let width = 0
  for (const { segment } of graphemes.segment(text)) width += WIDE.test(segment) ? 2 : 1
  return width
}

interface Row {
  /** From one pipe to the next, with the spaces around the text. */
  readonly cells: readonly Span[]
  readonly opened: boolean
  readonly closed: boolean
  /** The end of the line. */
  readonly end: number
}

/** The cells of the row that begins at `from`. */
function rowAt(state: EditorState, from: number): Row {
  const end = state.doc.lineAt(from).to
  const text = state.sliceDoc(from, end).trimEnd()
  const pipes = [...text.matchAll(/\\[\\|]|\|/g)]
    .filter(({ 0: sign }) => sign === '|')
    .map(({ index }) => from + index)
  const last = from + text.length
  const opened = pipes[0] === from
  const closed = pipes.length > Number(opened) && pipes.at(-1) === last - 1
  const edges = [...(opened ? [] : [from - 1]), ...pipes, ...(closed ? [] : [last])]
  return {
    cells: edges.slice(1).map((to, i) => ({ from: edges[i]! + 1, to })),
    opened,
    closed,
    end,
  }
}

type Alignment = 'left' | 'center' | 'right' | null

function alignmentOf(bar: string): Alignment {
  if (bar.endsWith(':')) return bar.startsWith(':') ? 'center' : 'right'
  return bar.startsWith(':') ? 'left' : null
}

/** The line below the header of a column `width` wide. */
function bar(alignment: Alignment, width: number): string {
  const left = alignment === 'left' || alignment === 'center' ? ':' : ''
  const right = alignment === 'right' || alignment === 'center' ? ':' : ''
  return left + '-'.repeat(width - left.length - right.length) + right
}

/** How much of the `room` in a cell goes before its text. */
function roomBefore(alignment: Alignment, room: number): number {
  if (alignment === 'right') return room
  return alignment === 'center' ? Math.floor(room / 2) : 0
}

/** The edits that line up a table: those before the texts of the cells, and those after them. */
function linedUp(state: EditorState, table: SyntaxNode): [ChangeSpec[], ChangeSpec[]] {
  const [header, line, ...rest] = [
    ...table.getChildren('TableHeader'),
    ...table.getChildren('TableDelimiter'),
    ...table.getChildren('TableRow'),
  ].map((node) => rowAt(state, node.from))
  const textOf = ({ from, to }: Span) => state.sliceDoc(from, to).trim()
  const rows = [header!, ...rest]
  const columns = line!.cells.map((cell, i) => ({
    alignment: alignmentOf(textOf(cell)),
    width: Math.max(3, ...rows.map(({ cells }) => (cells[i] ? widthOf(textOf(cells[i])) : 0))),
  }))

  const before: ChangeSpec[] = []
  const after: ChangeSpec[] = []
  const replace = (changes: ChangeSpec[], from: number, to: number, insert: string) => {
    if (state.sliceDoc(from, to) !== insert) changes.push({ from, to, insert })
  }
  for (const row of [line!, ...rows]) {
    row.cells.forEach((cell, i) => {
      const column = columns[i]
      const open = i === 0 && !row.opened ? '| ' : ' '
      const close = i === row.cells.length - 1 && !row.closed ? ' |' : ' '
      const raw = state.sliceDoc(cell.from, cell.to)
      if (row === line) {
        const { alignment, width } = column!
        replace(before, cell.from, cell.to, open + bar(alignment, width) + close)
        return
      }
      const text = raw.trim()
      const from = cell.from + (text ? raw.indexOf(text) : Math.min(1, raw.length))
      const room = (column?.width ?? 0) - widthOf(text)
      // In an empty cell, nothing goes before the place where its text will be.
      const left = text && column ? roomBefore(column.alignment, room) : 0
      replace(before, cell.from, from, open + ' '.repeat(left))
      replace(after, from + text.length, cell.to, ' '.repeat(Math.max(0, room - left)) + close)
    })
    const missing = columns.slice(row.cells.length)
    const last = row.cells.at(-1)!.to + Number(row.closed)
    replace(after, last, row.end, missing.map(({ width }) => ` ${' '.repeat(width)} |`).join(''))
  }
  return [before, after]
}

/** Lines up the pipes of the selected tables. */
export const formatTable: Format = (state) => {
  const { ranges } = state.selection
  const tree = treeUpTo(state, ranges.at(-1)!.to)
  const tables = new Map<number, SyntaxNode>()
  for (const range of ranges) {
    for (const table of allIn(tree, range, (name) => name === 'Table'))
      tables.set(table.from, table)
  }
  const edits = [...tables.values()].map((table) => linedUp(state, table))
  return edit(
    state,
    edits.flatMap(([before]) => before),
    edits.flatMap(([, after]) => after),
  )
}

const HEADERS = ['Column 1', 'Column 2'] as const

/** Adds an empty table below the block of the cursor. */
export const insertTable: Format = (state) => {
  const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`
  const table = [
    row(HEADERS),
    row(HEADERS.map((header) => '-'.repeat(header.length))),
    row(HEADERS.map((header) => ' '.repeat(header.length))),
  ]
  const places = blocksBelow(state)
  return edit(
    state,
    places.map(({ at, before, lead, after }) => ({
      from: at,
      insert: before + table.join(`\n${lead}`) + after,
    })),
    [],
    places.map(({ at, before }) => ({
      at,
      plus: before.length + '| '.length,
      length: HEADERS[0].length,
    })),
  )
}
