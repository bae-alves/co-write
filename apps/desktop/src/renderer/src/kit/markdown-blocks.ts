import type { ChangeSpec, EditorState, Line, TransactionSpec } from '@codemirror/state'
import type { SyntaxNode, Tree } from '@lezer/common'
import {
  allIn,
  blockAt,
  blocksBelow,
  edit,
  isBlank,
  LEAF,
  partsOf,
  RAW,
  treeUpTo,
  type Format,
  type Parts,
} from './markdown-syntax'

export type ListKind = 'bullet' | 'ordered' | 'task'

interface LineSpan {
  readonly first: number
  readonly last: number
}

/** `spans` in order, joined where they share a line. */
function joined(spans: readonly LineSpan[]): LineSpan[] {
  const result: LineSpan[] = []
  for (const span of spans) {
    const before = result.at(-1)
    if (before && span.first <= before.last) {
      result[result.length - 1] = {
        first: before.first,
        last: span.last,
      }
    } else result.push(span)
  }
  return result
}

/** The lines of every range. One that ends before the text of a line leaves that line out. */
const lineSpans = (state: EditorState): LineSpan[] =>
  joined(
    state.selection.ranges.map(({ from, to }) => {
      const end = state.doc.lineAt(to)
      return {
        first: state.doc.lineAt(from).number,
        last: to === end.from && to > from ? end.number - 1 : end.number,
      }
    }),
  )

/** `lineSpans` without the empty lines at their ends, and with all of the blocks `is` accepts. */
function wholeBlocks(state: EditorState, tree: Tree, is: RegExp): LineSpan[] {
  const spans = lineSpans(state).map(({ first, last }) => {
    while (first < last && isBlank(state.doc.line(first).text)) first++
    while (first < last && isBlank(state.doc.line(last).text)) last--
    const span = { from: state.doc.line(first).from, to: state.doc.line(last).to }
    for (const block of allIn(tree, span, (name) => is.test(name))) {
      first = Math.min(first, state.doc.lineAt(block.from).number)
      last = Math.max(last, state.doc.lineAt(block.to).number)
    }
    return { first, last }
  })
  return joined(spans)
}

const linesOf = (state: EditorState, first: number, last: number): Line[] =>
  Array.from({ length: last - first + 1 }, (_, i) => state.doc.line(first + i))

/** The lines to format: those with text, or a single one without. */
const selectedLines = (state: EditorState): Line[] =>
  lineSpans(state).flatMap(({ first, last }) =>
    linesOf(state, first, last).filter((line) => first === last || !isBlank(line.text)),
  )

const treeOf = (state: EditorState): Tree =>
  treeUpTo(state, state.doc.lineAt(state.selection.ranges.at(-1)!.to).to)

/** Makes headings of the selected lines, or paragraphs with level 0. */
export const setHeading =
  (level: number): Format =>
  (state) => {
    const tree = treeOf(state)
    const sign = level === 0 ? '' : `${'#'.repeat(level)} `
    const changes: ChangeSpec[] = []
    const underlined = new Set<number>()
    for (const line of selectedLines(state)) {
      const { box, start } = partsOf(line.text)
      if (box || blockAt(tree, line, (name) => RAW.test(name))) continue
      const heading = blockAt(tree, line, (name) => name.startsWith('SetextHeading'))
      if (heading) {
        if (underlined.has(heading.from)) continue
        underlined.add(heading.from)
        if (heading.name.endsWith(String(level))) continue
        const mark = heading.getChild('HeaderMark')!
        if (sign) changes.push({ from: heading.from, insert: sign })
        const end = state.doc.lineAt(mark.from).number
        for (let n = state.doc.lineAt(heading.from).number + 1; n < end; n++) {
          const next = state.doc.line(n)
          const { start: text } = partsOf(next.text)
          changes.push({ from: next.from - 1, to: next.from + text, insert: ' ' })
        }
        changes.push({ from: state.doc.line(end - 1).to, to: mark.to })
        continue
      }
      const text = line.text.slice(start)
      const opened = /^#{1,6}(?:[ \t]+|$)/.exec(text)?.[0] ?? ''
      const closed = opened ? (/[ \t]+#+[ \t]*$/.exec(text.slice(opened.length))?.[0] ?? '') : ''
      if (opened.trim() === sign.trim()) continue
      changes.push({ from: line.from + start, to: line.from + start + opened.length, insert: sign })
      if (closed) changes.push({ from: line.to - closed.length, to: line.to })
    }
    return edit(state, changes)
  }

const isOrdered = (marker: string) => /\d/.test(marker)

function kindOf({ marker, box }: Parts): ListKind | null {
  if (box) return 'task'
  if (!marker) return null
  return isOrdered(marker) ? 'ordered' : 'bullet'
}

const isItem = (name: string) => name === 'ListItem'

/** Whether `line` goes on with the text of a list item, and doesn't begin one itself. */
function isInItem(state: EditorState, tree: Tree, line: Line): boolean {
  const item = blockAt(tree, line, isItem)
  if (!item) return false
  const { indent, lead } = partsOf(state.doc.lineAt(item.from).text)
  return partsOf(line.text).indent.length >= indent.length + lead.length
}

/**
 * The empty lines that keep `items` apart from the list they are taken out of: text right below an
 * item goes on with it, and a number right below text is a part of that.
 */
function gaps(state: EditorState, tree: Tree, items: readonly Line[]) {
  const numbers = new Set(items.map((line) => line.number))
  const before: ChangeSpec[] = []
  const after: ChangeSpec[] = []
  for (const line of items) {
    const { quote } = partsOf(line.text)
    const gap = quote.trimEnd()
    if (line.number > 1 && !numbers.has(line.number - 1)) {
      const above = state.doc.line(line.number - 1)
      if (partsOf(above.text).marker || isInItem(state, tree, above)) {
        before.push({ from: line.from, insert: `${gap}\n` })
      }
    }
    const item = blockAt(tree, line, isItem)
    const last = item ? state.doc.lineAt(item.to) : line
    if (
      last.number === state.doc.lines ||
      (last.number !== line.number && partsOf(last.text).marker)
    )
      continue
    const below = state.doc.line(last.number + 1)
    const { marker } = partsOf(below.text)
    if (numbers.has(below.number) || !isOrdered(marker) || parseInt(marker) === 1) continue
    after.push({ from: last.to, insert: `\n${gap}` })
  }
  return { before, after }
}

/** Where the text of a line in `count` quotes begins. */
function afterQuotes(text: string, count: number): number {
  let at = 0
  for (let i = 0; i < count; i++) at += /^ {0,3}>[ \t]?/.exec(text.slice(at))?.[0].length ?? 0
  return at
}

const numberAfter = (above: string, own: string) =>
  above ? `${parseInt(above) + 1}${above.at(-1)!}` : own || '1.'

/** Makes list items of the selected lines, or takes them out if they all are. */
export const toggleList =
  (kind: ListKind): Format =>
  (state) => {
    const tree = treeOf(state)
    const lines = selectedLines(state).filter(
      (line) => !blockAt(tree, line, (name) => RAW.test(name) || name.startsWith('Setext')),
    )
    const own = lines.filter((line) => partsOf(line.text).marker || !isInItem(state, tree, line))
    const targets = own.length > 0 ? own : lines
    if (targets.length === 0) return null

    /** The new markers, by line. */
    const leads = new Map<number, string>()
    /** How much further in the lines of an item go. */
    const shifts = new Map<number, { at: number; by: number }>()
    const changes: ChangeSpec[] = []
    const off = targets.every((line) => kindOf(partsOf(line.text)) === kind)

    /** The marker of the item before `line` in the same list. */
    const markerAbove = (line: Line): string => {
      const { quote, indent } = partsOf(line.text)
      for (let n = line.number - 1; n > 0; n--) {
        const { text } = state.doc.line(n)
        if (isBlank(text)) continue
        const above = partsOf(text)
        if (above.quote !== quote || above.indent.length < indent.length) return ''
        if (above.indent.length === indent.length) return leads.get(n)?.trim() ?? above.marker
      }
      return ''
    }
    const setLead = (line: Line, lead: string, box: string) => {
      const parts = partsOf(line.text)
      const from = line.from + parts.quote.length + parts.indent.length
      leads.set(line.number, lead)
      if (parts.lead + parts.box !== lead + box) {
        changes.push({ from, to: line.from + parts.start, insert: lead + box })
      }
      const item = parts.marker ? blockAt(tree, line, isItem) : null
      const by = lead.length - parts.lead.length
      if (!item || by === 0) return
      const quotes = parts.quote.split('>').length - 1
      for (const inner of linesOf(state, line.number + 1, state.doc.lineAt(item.to).number)) {
        const at = afterQuotes(inner.text, quotes)
        const spaces = /^ */.exec(inner.text.slice(at))![0].length
        if (spaces < parts.indent.length + parts.lead.length) continue
        const { by: more = 0 } = shifts.get(inner.number) ?? {}
        shifts.set(inner.number, { at: inner.from + at, by: more + by })
      }
    }

    for (const line of targets) {
      const { marker, box } = partsOf(line.text)
      const above = markerAbove(line)
      if (off) setLead(line, '', '')
      else if (kind === 'ordered') {
        const own = isOrdered(marker) ? marker : ''
        setLead(line, `${numberAfter(isOrdered(above) ? above : '', own)} `, '')
      } else if (marker && (kind === 'task' || !isOrdered(marker))) {
        setLead(line, `${marker} `, kind === 'task' ? box || '[ ] ' : '')
      } else {
        const sign = above && !isOrdered(above) ? above : '-'
        setLead(line, `${sign} `, kind === 'task' ? box || '[ ] ' : '')
      }
    }

    if (kind === 'ordered' && !off) {
      const last = targets.at(-1)!
      const { indent } = partsOf(last.text)
      for (let n = last.number + 1; n <= state.doc.lines; n++) {
        const line = state.doc.line(n)
        const below = partsOf(line.text)
        if (isBlank(line.text)) continue
        if (below.indent.length < indent.length) break
        if (below.indent.length > indent.length) continue
        if (!isOrdered(below.marker)) break
        setLead(line, `${numberAfter(markerAbove(line), below.marker)} `, below.box)
      }
    }

    for (const { at, by } of shifts.values()) {
      changes.push(by > 0 ? { from: at, insert: ' '.repeat(by) } : { from: at, to: at - by })
    }
    if (!off) return edit(state, changes)
    const { before, after } = gaps(state, tree, targets)
    return edit(state, [...before, ...changes], after)
  }

/** Ticks the selected tasks off, or none of them if they all are. */
export const toggleTasksDone: Format = (state) => {
  const tasks = selectedLines(state).filter((line) => partsOf(line.text).box)
  const done = tasks.every((line) => /[xX]/.test(partsOf(line.text).box))
  return edit(
    state,
    tasks.map((line) => {
      const { box, start } = partsOf(line.text)
      const from = line.from + start - box.length + 1
      return { from, to: from + 1, insert: done ? ' ' : 'x' }
    }),
  )
}

/** Quotes the selected blocks, or takes the outer quote off if they all are quoted. */
export const toggleQuote: Format = (state) => {
  const tree = treeOf(state)
  const numbers = new Set<number>()
  for (const { first, last } of wholeBlocks(state, tree, LEAF)) {
    for (let n = first; n <= last; n++) numbers.add(n)
  }
  const lines = [...numbers].sort((a, b) => a - b).map((n) => state.doc.line(n))
  const isQuoted = (line: Line) =>
    partsOf(line.text).quote !== '' || blockAt(tree, line, (name) => name === 'Blockquote') !== null
  const quoted = lines.every((line) => isQuoted(line) || (lines.length > 1 && !line.text.trim()))
  return edit(
    state,
    lines.map((line) => {
      if (!quoted) {
        const sign = line.text === '' && lines.length > 1 ? '>' : '> '
        return { from: line.from, insert: sign }
      }
      const sign = /^ {0,3}>[ \t]?/.exec(line.text)?.[0] ?? ''
      return { from: line.from, to: line.from + sign.length }
    }),
  )
}

/** Where a block around some lines begins, and what every other line of it begins with. */
function container(state: EditorState, first: number, last: number): { at: number; lead: string } {
  const [line, ...others] = linesOf(state, first, last)
  const { quote, indent, lead, start } = partsOf(line!.text)
  const inner = indent.length + lead.length
  const texts = others.filter(({ text }) => !isBlank(text)).map(({ text }) => partsOf(text))
  if (texts.every((parts) => parts.indent.length >= inner)) {
    return { at: line!.from + start, lead: quote + ' '.repeat(inner) }
  }
  const spaces = Math.min(indent.length, ...texts.map((parts) => parts.indent.length))
  return { at: line!.from + quote.length + spaces, lead: quote + ' '.repeat(spaces) }
}

/** Puts every selected group of lines between `sign` and `sign`, made for the text of the group. */
function fence(state: EditorState, signFor: (text: string) => string, cursorAtSign: boolean) {
  const blocks = wholeBlocks(state, treeOf(state), RAW).map(({ first, last }) => {
    const { at, lead } = container(state, first, last)
    const end = state.doc.line(last).to
    return { at, lead, end, sign: signFor(state.sliceDoc(at, end)) }
  })
  return edit(
    state,
    blocks.map(({ at, lead, sign }) => ({ from: at, insert: `${sign}\n${lead}` })),
    blocks.map(({ end, lead, sign }) => ({ from: end, insert: `\n${lead}${sign}` })),
    cursorAtSign ? blocks.map(({ at, sign }) => ({ at, plus: sign.length })) : undefined,
  )
}

/** Takes away the line `first` and the line `last`, if any, but not what is around the block. */
function unfence(state: EditorState, first: Line, last: Line | null): ChangeSpec[] {
  const from = first.from + partsOf(first.text).start
  const isEmpty = (last?.number ?? state.doc.lines + 1) === first.number + 1
  if (isEmpty) return [{ from, to: (last ?? first).to }]
  const content = state.doc.line(first.number + 1)
  const { quote, indent } = partsOf(content.text)
  const spaces = Math.min(indent.length, partsOf((last ?? content).text).indent.length)
  const open = { from, to: content.from + quote.length + spaces }
  return last ? [open, { from: last.from - 1, to: last.to }] : [open]
}

/** Takes the selection out of the `name` blocks it is in; null if any of it isn't in one. */
function unfenced(state: EditorState, name: string): TransactionSpec | null {
  const tree = treeOf(state)
  const blocks = new Map<number, SyntaxNode>()
  for (const { from, to } of state.selection.ranges) {
    const block = allIn(tree, { from, to }, (other) => other === name).find(
      (node) => node.from <= from && to <= node.to,
    )
    if (!block) return null
    blocks.set(block.from, block)
  }
  return edit(
    state,
    [...blocks.values()].flatMap((block) => {
      const closed = block.getChildren(name === 'Formula' ? 'FormulaMark' : 'CodeMark').length > 1
      return unfence(
        state,
        state.doc.lineAt(block.from),
        closed ? state.doc.lineAt(block.to) : null,
      )
    }),
  )
}

/** Puts the selected lines in a code block, ready for its language, or takes them out of theirs. */
export const toggleCodeBlock: Format = (state) =>
  unfenced(state, 'FencedCode') ??
  fence(
    state,
    (text) => {
      const runs = text.match(/`{3,}/g) ?? []
      return '`'.repeat(Math.max(3, ...runs.map((run) => run.length + 1)))
    },
    true,
  )

/** Puts the selected lines in a formula, or takes them out of theirs. */
export const toggleMathBlock: Format = (state) =>
  unfenced(state, 'Formula') ?? fence(state, () => '$$', false)

/** Draws a line across the page below the block of the cursor. */
export const addRule: Format = (state) => {
  const places = blocksBelow(state)
  return edit(
    state,
    places.map(({ at, before, lead }) => ({ from: at, insert: `${before}---\n${lead}` })),
    [],
    places.map(({ at, before, lead }) => ({ at, plus: `${before}---\n${lead}`.length })),
  )
}
