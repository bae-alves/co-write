import {
  EditorSelection,
  type ChangeSpec,
  type EditorState,
  type SelectionRange,
  type TransactionSpec,
} from '@codemirror/state'
import type { SyntaxNode, Tree } from '@lezer/common'
import { allIn, inCode, treeUpTo, type Format, type Span } from './markdown-syntax'

export type Mark = 'strong' | 'emphasis' | 'strikethrough' | 'code'

const MARKS: Readonly<Record<Mark, { readonly node: string; readonly sign: string }>> = {
  strong: { node: 'StrongEmphasis', sign: '**' },
  emphasis: { node: 'Emphasis', sign: '*' },
  strikethrough: { node: 'Strikethrough', sign: '~~' },
  code: { node: 'InlineCode', sign: '`' },
}

/** Blocks whose text can be formatted. Emphasis never crosses their borders. */
const TEXT_BLOCK = /^(Paragraph|(ATX|Setext)Heading\d|Task|TableCell)$/
/** What belongs to the line, not to its text. */
const LINE_MARKUP = new Set(['HeaderMark', 'TaskMarker', 'QuoteMark'])
const SIGNS = new Set([...LINE_MARKUP, 'EmphasisMark', 'StrikethroughMark'])
/** Formatted as a whole or not at all. */
const WHOLE = new Set([
  'InlineCode',
  'Image',
  'Link',
  'Autolink',
  'URL',
  'HTMLTag',
  'Escape',
  'Entity',
])

const isSpace = (char: string) => char === '' || /\s/.test(char)
const isPunctuation = (char: string) => /[\p{P}\p{S}]/u.test(char)
const isLetter = (char: string) => !isSpace(char) && !isPunctuation(char)

/** `span` without the spaces and `markup` at its ends. */
function trimmed(state: EditorState, tree: Tree, { from, to }: Span, names = LINE_MARKUP): Span {
  const markup = allIn(tree, { from, to }, (name) => names.has(name))
  const blank = (at: number) => isSpace(state.sliceDoc(at, at + 1))
  const over = (at: number) => markup.find((mark) => mark.from <= at && at < mark.to)
  while (from < to && (blank(from) || over(from))) from = over(from)?.to ?? from + 1
  while (from < to && (blank(to - 1) || over(to - 1))) to = over(to - 1)?.from ?? to - 1
  return { from: Math.min(from, to), to }
}

/** The text of a formatted node, without its signs and the spaces that keep backticks off them. */
function contentOf(state: EditorState, node: SyntaxNode): Span {
  const from = node.firstChild!.to
  const to = node.lastChild!.from
  const padded = /^ (`.*|.*`) $/s.test(state.sliceDoc(from, to)) && node.name === 'InlineCode'
  return padded ? { from: from + 1, to: to - 1 } : { from, to }
}

const FORMATS = new Set(Object.values(MARKS).map(({ node }) => node))

/** `span` around or inside of `node`, but never across one of its ends or among its signs. */
function fitted(state: EditorState, span: Span, node: SyntaxNode, own: string): Span {
  const content = contentOf(state, node)
  let { from, to } = span
  if (to > node.from && to <= content.from) to = node.from
  if (from >= content.to && from < node.to) from = node.to
  const apart = to <= node.from || from >= node.to
  const whole = from <= node.from && to >= node.to
  if (apart || whole) return { from, to }
  if (from >= node.from && to <= node.to) {
    return { from: Math.max(from, content.from), to: Math.min(to, content.to) }
  }
  // Half of the same format is joined with it or taken out of it; others can't cross.
  if (node.name === own) return { from, to }
  return { from: Math.min(from, node.from), to: Math.max(to, node.to) }
}

/** `span` with all of what may only be formatted as a whole. */
function grown(tree: Tree, { from, to }: Span, own: string): Span {
  for (const node of allIn(tree, { from, to }, (name) => WHOLE.has(name))) {
    if (node.name === own || to <= node.from || from >= node.to) continue
    if (from <= node.from && to >= node.to) continue
    // Of a link, its text can be formatted by itself.
    const [open, close] = node.name === 'Link' ? node.getChildren('LinkMark') : []
    if (open && close && from >= open.to && to <= close.from) continue
    from = Math.min(from, node.from)
    to = Math.max(to, node.to)
  }
  return { from, to }
}

/**
 * Signs between a letter and punctuation are plain text, as in `**a.**b`. So `span` leaves out such
 * punctuation, or takes in the rest of the word where that is markup.
 */
function readable(state: EditorState, tree: Tree, { from, to }: Span, sign: string): Span {
  const { text, from: start } = state.doc.lineAt(from)
  const { text: endText, from: endStart } = state.doc.lineAt(to)
  const markupAt = (at: number, side: 'from' | 'to') =>
    allIn(tree, { from: at, to: at }, (name) => FORMATS.has(name) || WHOLE.has(name)).some(
      (node) => node[side] === at,
    )
  let first = from - start
  while (text[first] === sign[0]) first++
  if (isPunctuation(text[first] ?? '') && isLetter(text[from - start - 1] ?? '')) {
    if (!markupAt(from, 'from')) return { from: from + 1, to }
    while (isLetter(text[from - start - 1] ?? '')) from--
  }
  let last = to - endStart - 1
  while (endText[last] === sign[0]) last--
  if (isPunctuation(endText[last] ?? '') && isLetter(endText[to - endStart] ?? '')) {
    if (!markupAt(to, 'to')) return { from, to: to - 1 }
    while (isLetter(endText[to - endStart] ?? '')) to++
  }
  return { from, to }
}

/** The nearest `span` that can be formatted; null if there is no text in it. */
function formattable(state: EditorState, tree: Tree, span: Span, mark: Mark): Span | null {
  const { node: own, sign } = MARKS[mark]
  let { from, to } = trimmed(state, tree, span)
  for (let steps = 0; from < to && steps < 20; steps++) {
    let next: Span = { from, to }
    for (const node of allIn(tree, next, (name) => FORMATS.has(name))) {
      next = fitted(state, next, node, own)
    }
    next = trimmed(state, tree, next)
    if (next.from < next.to) next = grown(tree, next, own)
    if (next.from < next.to && mark !== 'code') next = readable(state, tree, next, sign)
    if (next.from === from && next.to === to) return next
    ;({ from, to } = next)
  }
  return from < to ? { from, to } : null
}

function merged(spans: readonly Span[]): Span[] {
  const result: Span[] = []
  for (const span of spans.toSorted((a, b) => a.from - b.from)) {
    const last = result.at(-1)
    if (last && span.from <= last.to) {
      result[result.length - 1] = { from: last.from, to: Math.max(last.to, span.to) }
    } else result.push(span)
  }
  return result
}

/** The signs to put around `text`. Those of code must differ from the backticks in it. */
function signsFor(mark: Mark, text: string): [open: string, close: string] {
  const { sign } = MARKS[mark]
  if (mark !== 'code') return [sign, sign]
  const used = new Set(text.match(/`+/g)?.map((run) => run.length))
  let length = 1
  while (used.has(length)) length++
  const ticks = sign.repeat(length)
  return /^`|`$/.test(text) ? [`${ticks} `, ` ${ticks}`] : [ticks, ticks]
}

/** Whether there is nothing but the signs of `mark` around `pos`: what it inserts at a cursor. */
function inEmptyPair(state: EditorState, mark: Mark, pos: number): boolean {
  const { sign } = MARKS[mark]
  const char = sign[0]!
  const { text, from } = state.doc.lineAt(pos)
  let before = 0
  while (text[pos - from - before - 1] === char) before++
  let after = 0
  while (text[pos - from + after] === char) after++
  const has = (count: number) => (sign.length === 1 ? count % 2 === 1 : count >= 2)
  return before === after && has(before)
}

/** The nodes formatted with `mark` that overlap or touch `span`. */
const formatsIn = (tree: Tree, span: Span, mark: Mark) =>
  allIn(tree, span, (name) => name === MARKS[mark].node)

/** The signs of a formatted node. */
function signsOf(state: EditorState, node: SyntaxNode): [open: Span, close: Span] {
  const { from, to } = contentOf(state, node)
  return [
    { from: node.from, to: from },
    { from: to, to: node.to },
  ]
}

/** Whether all the text in `span` is formatted with `mark`. */
function isFormatted(state: EditorState, tree: Tree, span: Span, mark: Mark): boolean {
  const isPlain = (part: Span) => {
    const { from, to } = trimmed(state, tree, part, SIGNS)
    return from < to
  }
  let end = span.from
  for (const node of formatsIn(tree, span, mark)) {
    if (isPlain({ from: end, to: Math.max(end, node.from) })) return false
    end = node.to
  }
  return !isPlain({ from: Math.min(end, span.to), to: span.to })
}

/** Takes the format off `span`. What is left of it on either side keeps it. */
function unformat(state: EditorState, tree: Tree, span: Span, mark: Mark): ChangeSpec[] {
  const { sign } = MARKS[mark]
  return formatsIn(tree, span, mark).flatMap((node): ChangeSpec[] => {
    const [open, close] = signsOf(state, node)
    const text = { from: open.to, to: close.from }
    const before = trimmed(state, tree, { ...text, to: Math.max(text.from, span.from) })
    const after = trimmed(state, tree, { ...text, from: Math.min(text.to, span.to) })
    const cutsWord = [before.to, after.from].some(
      (at) => isLetter(state.sliceDoc(at - 1, at)) && isLetter(state.sliceDoc(at, at + 1)),
    )
    // Underscores only work around whole words.
    const [left, right] =
      cutsWord && mark !== 'code'
        ? [sign, sign]
        : [state.sliceDoc(open.from, open.to), state.sliceDoc(close.from, close.to)]
    return [
      ...(before.from < before.to
        ? [
            { ...open, insert: left },
            { from: before.to, insert: right },
          ]
        : [open]),
      ...(after.from < after.to
        ? [
            { from: after.from, insert: left },
            { ...close, insert: right },
          ]
        : [close]),
    ]
  })
}

/** Formats `span` and all it touches of the same format: two in a row would run together. */
function format(state: EditorState, tree: Tree, span: Span, mark: Mark): ChangeSpec[] {
  const parts = formatsIn(tree, span, mark)
  const from = Math.min(span.from, ...parts.map((node) => node.from))
  const to = Math.max(span.to, ...parts.map((node) => node.to))
  const signs = parts.flatMap((node) => signsOf(state, node))
  const removed = state.changes(signs)
  const text = removed.apply(state.doc).sliceString(from, removed.mapPos(to))
  const [open, close] = signsFor(mark, text)
  return [{ from, insert: open }, ...signs, { from: to, insert: close }]
}

/** Formats the selection, or takes the format off if all of it has it. */
export const toggleMark =
  (mark: Mark): Format =>
  (state) => {
    const { node: name, sign } = MARKS[mark]
    const { ranges } = state.selection
    const tree = treeUpTo(state, ranges.at(-1)!.to)

    const edit = (
      changes: ChangeSpec[],
      move: (
        range: SelectionRange,
        mapPos: (pos: number, assoc?: number) => number,
      ) => SelectionRange,
    ): TransactionSpec => {
      const done = state.changes(changes)
      const moved = ranges.map((range) => move(range, (pos, assoc) => done.mapPos(pos, assoc)))
      return {
        changes: done,
        selection: EditorSelection.create(moved, state.selection.mainIndex),
        scrollIntoView: true,
        userEvent: 'input.format',
      }
    }

    if (ranges.every(({ empty, head }) => empty && inEmptyPair(state, mark, head))) {
      const pairs = ranges.map(({ head }) => ({ from: head - sign.length, to: head + sign.length }))
      return edit(pairs, ({ head }, mapPos) => EditorSelection.cursor(mapPos(head)))
    }

    /** The format a cursor is in. */
    const around = (pos: number) =>
      formatsIn(tree, { from: pos, to: pos }, mark).find((node) => node.from < pos && pos < node.to)
    const endingAt = (pos: number) => {
      const node = around(pos)
      return node && contentOf(state, node).to === pos ? node : null
    }
    if (ranges.every(({ empty, head }) => empty && endingAt(head))) {
      return edit([], ({ head }) => EditorSelection.cursor(endingAt(head)!.to))
    }

    const spans: Span[] = []
    /** Where there is nothing to format yet, but soon will be. */
    const starts: number[] = []
    for (const range of ranges) {
      if (!range.empty) {
        for (const block of allIn(tree, range, (other) => TEXT_BLOCK.test(other))) {
          const from = Math.max(range.from, block.from)
          const to = Math.min(range.to, block.to)
          const span = formattable(state, tree, { from, to }, mark)
          if (span) spans.push(span)
        }
      } else if (!inCode(tree, range.head)) {
        const own = around(range.head)
        const span = own
          ? contentOf(state, own)
          : grown(tree, state.wordAt(range.head) ?? range, name)
        if (span.from < span.to) spans.push(span)
        else starts.push(range.head)
      }
    }
    const targets = merged(spans)
    if (targets.length === 0 && starts.length === 0) return null

    const plain = targets.filter((span) => !isFormatted(state, tree, span, mark))
    const changes =
      starts.length === 0 && plain.length === 0
        ? targets.flatMap((span) => unformat(state, tree, span, mark))
        : [
            ...starts.map((from) => ({ from, insert: sign + sign })),
            ...plain.flatMap((span) => format(state, tree, span, mark)),
          ]

    return edit(changes, (range, mapPos) => {
      if (range.empty && starts.includes(range.head)) {
        return EditorSelection.cursor(mapPos(range.head, -1) + sign.length)
      }
      if (range.empty) {
        const opens = targets.some((span) => span.from === range.head)
        return EditorSelection.cursor(mapPos(range.head, opens ? 1 : -1))
      }
      const [from, to] = [mapPos(range.from, 1), mapPos(range.to, -1)]
      return range.anchor <= range.head
        ? EditorSelection.range(from, to)
        : EditorSelection.range(to, from)
    })
  }
