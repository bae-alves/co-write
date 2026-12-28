import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type Line,
  type TransactionSpec,
} from '@codemirror/state'
import type { SyntaxNode, Tree } from '@lezer/common'

/** An edit of the current selection; null where it doesn't apply. */
export type Format = (state: EditorState) => TransactionSpec | null

export interface Span {
  readonly from: number
  readonly to: number
}

const CODE_BLOCKS = new Set(['FencedCode', 'Formula', 'CodeBlock', 'HTMLBlock'])

/** The syntax up to `to`. A long document may not be parsed that far yet. */
export const treeUpTo = (state: EditorState, to: number): Tree =>
  ensureSyntaxTree(state, to, 200) ?? syntaxTree(state)

/** The nodes `is` accepts that overlap or touch `span`, outer ones before what is in them. */
export function allIn(tree: Tree, { from, to }: Span, is: (name: string) => boolean): SyntaxNode[] {
  const found: SyntaxNode[] = []
  tree.iterate({ from, to, enter: (node) => void (is(node.name) && found.push(node.node)) })
  return found
}

/** Whether `pos` is in a block that shows its text as it is. */
export function inCode(tree: Tree, pos: number): boolean {
  for (let node: SyntaxNode | null = tree.resolveInner(pos, -1); node; node = node.parent) {
    if (CODE_BLOCKS.has(node.name)) return true
  }
  return false
}

/** A line taken apart: `> ` quote marks, spaces, `- ` or `1. ` with an optional `[ ] `, the rest. */
export interface Parts {
  readonly quote: string
  readonly indent: string
  readonly marker: string
  /** The marker with the space after it; what it holds is this much further in. */
  readonly lead: string
  readonly box: string
  /** Where the text begins, in the line. */
  readonly start: number
}

const PARTS =
  /^((?: {0,3}>[ \t]?)*)([ \t]*)(?:(([-+*]|\d{1,9}[.)])(?:[ \t]+|$))((?:\[[ xX]\](?:[ \t]+|$))?))?/

export function partsOf(text: string): Parts {
  const [all, quote = '', indent = '', lead = '', marker = '', box = ''] = PARTS.exec(text)!
  return { quote, indent, marker, lead, box, start: all.length }
}

/** Blocks whose lines are not text of their own. */
export const RAW = /^(FencedCode|Formula|CodeBlock|HTMLBlock|Table|HorizontalRule)$/
/** Blocks that hold text or code, not other blocks. */
export const LEAF =
  /^(Paragraph|(ATX|Setext)Heading\d|FencedCode|Formula|CodeBlock|HTMLBlock|Table|HorizontalRule|LinkReference)$/

export const isBlank = (text: string) =>
  partsOf(text).start === text.length && !partsOf(text).marker

/** The nearest node around the text of `line` that `is` accepts, by its name and its parent's. */
export function blockAt(
  tree: Tree,
  line: Line,
  is: (name: string, parent: string) => boolean,
): SyntaxNode | null {
  const { quote, indent } = partsOf(line.text)
  let node: SyntaxNode | null = tree.resolveInner(line.from + quote.length + indent.length, 1)
  while (node && !is(node.name, node.parent?.name ?? '')) node = node.parent
  return node
}

/** Where a block of its own goes that is added at a cursor: below the block the cursor is in. */
interface Below {
  readonly at: number
  /** What each of its lines begins with, as in a quote. */
  readonly lead: string
  /** What goes before its first line, and after its last, to keep it apart from the text there. */
  readonly before: string
  readonly after: string
}

export function blocksBelow(state: EditorState): Below[] {
  const { ranges } = state.selection
  const tree = treeUpTo(state, state.doc.lineAt(ranges.at(-1)!.to).to)
  const places = ranges.map(({ head }): Below => {
    const line = state.doc.lineAt(head)
    const block = blockAt(tree, line, (name, parent) => /^(Document|Blockquote)$/.test(parent))
    const last = block ? state.doc.lineAt(block.to) : line
    const lead = partsOf(last.text).quote
    const gap = lead.trimEnd()
    const isText = (number: number) =>
      number > 0 && number <= state.doc.lines && !isBlank(state.doc.line(number).text)
    const before = isText(last.number)
      ? `\n${gap}\n${lead}`
      : isText(last.number - 1)
        ? `\n${lead}`
        : ''
    return { at: last.to, lead, before, after: isText(last.number + 1) ? `\n${gap}` : '' }
  })
  return places.filter(({ at }, i) => at !== places[i - 1]?.at)
}

/** Where to put a cursor, or a selection: `plus` behind what an edit puts at `at`. */
interface Place {
  readonly at: number
  readonly plus: number
  readonly length?: number
}

/**
 * `changes`, then `closing`, which stays behind the selection where they are at the same place. The
 * selection moves along, or to `cursors`: places in the text, and how far behind them.
 */
export function edit(
  state: EditorState,
  changes: readonly ChangeSpec[],
  closing: readonly ChangeSpec[] = [],
  cursors?: readonly Place[],
): TransactionSpec | null {
  if (changes.length === 0 && closing.length === 0) return null
  const before = state.changes(changes)
  const after = state.changes(closing).map(before)
  const move = (pos: number) => after.mapPos(before.mapPos(pos, 1), -1)
  const { ranges, mainIndex } = state.selection
  return {
    changes: before.compose(after),
    selection: cursors
      ? EditorSelection.create(
          cursors.map(({ at, plus, length = 0 }) => {
            const from = after.mapPos(before.mapPos(at, -1) + plus, -1)
            return EditorSelection.range(from, from + length)
          }),
        )
      : EditorSelection.create(
          ranges.map(({ anchor, head }) => EditorSelection.range(move(anchor), move(head))),
          mainIndex,
        ),
    scrollIntoView: true,
    userEvent: 'input.format',
  }
}
