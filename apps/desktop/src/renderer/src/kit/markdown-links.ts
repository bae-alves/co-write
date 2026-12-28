import { EditorSelection, type EditorState, type SelectionRange } from '@codemirror/state'
import type { SyntaxNode, Tree } from '@lezer/common'
import { fileKind, isExternalUrl, isImage } from '@co-write/shared'
import { allIn, inCode, treeUpTo, type Format } from './markdown-syntax'

/** The address `text` is, if it is one. */
function addressIn(text: string): string | null {
  if (/\s/.test(text)) return null
  if (isExternalUrl(text)) return text
  return /^[^\s:/@]+@[^\s:/@]+\.[^\s:/@]+$/.test(text) ? `mailto:${text}` : null
}

/** The path or address of the image `text` is, if it is one. */
function imageIn(text: string): string | null {
  const path = isExternalUrl(text) ? new URL(text).pathname : text
  return /^[^\n]*[^\s/][^\n]*$/.test(text) && isImage(fileKind(path)) ? text : null
}

/** `address` as it can stand in `(…)`. */
export const linkTarget = (address: string): string =>
  /[\s()<>]/.test(address) ? `<${address.replace(/[<>]/g, '\\$&')}>` : address

/** `text` with a backslash before every bracket that has no partner. */
function escapeBrackets(text: string): string {
  const open: number[] = []
  const single = new Set<number>()
  for (const { 0: found, index } of text.matchAll(/\\.|[[\]]/gs)) {
    if (found === '[') open.push(index)
    else if (found === ']' && open.pop() === undefined) single.add(index)
  }
  for (const index of open) single.add(index)
  return text.replace(/[[\]]/g, (sign, index: number) => (single.has(index) ? `\\${sign}` : sign))
}

/** The innermost `name` node that `range` is in, or a selection covers. */
const around = (tree: Tree, { from, to, empty }: SelectionRange, name: string) =>
  allIn(tree, { from, to }, (other) => other === name).findLast((node) =>
    empty ? node.from < from && to < node.to : node.from <= from && to <= node.to,
  )

/** Where the address of a link is; where it would go if there is none. */
function addressOf(state: EditorState, node: SyntaxNode): { from: number; to: number } | null {
  const url = node.getChild('URL')
  if (url) {
    const wrapped = state.sliceDoc(url.from, url.from + 1) === '<'
    return wrapped ? { from: url.from + 1, to: url.to - 1 } : { from: url.from, to: url.to }
  }
  const open = node
    .getChildren('LinkMark')
    .find((mark) => state.sliceDoc(mark.from, mark.to) === '(')
  return open ? { from: open.to, to: open.to } : null
}

interface Kind {
  readonly node: 'Link' | 'Image'
  readonly open: string
  readonly addressIn: (text: string) => string | null
  /** What a cursor between words is for: the text of a link, the address of an image. */
  readonly begins: 'text' | 'address'
}

/** Puts a link around the selection, or selects the address of the one it is in. */
const insert =
  ({ node, open, addressIn, begins }: Kind): Format =>
  (state) => {
    const { ranges } = state.selection
    const tree = treeUpTo(state, ranges.at(-1)!.to)
    const isPossible = ranges.every((range) => {
      if (inCode(tree, range.from) || around(tree, range, 'InlineCode')) return false
      if (/\n\s*\n/.test(state.sliceDoc(range.from, range.to))) return false
      // A link can't have another one in it.
      const others = allIn(tree, range, (name) => name === node && name === 'Link').filter((link) =>
        addressOf(state, link),
      )
      return range.empty || others.length === 0 || around(tree, range, node) !== undefined
    })
    if (!isPossible) return null
    const spec = state.changeByRange((range) => {
      const own = around(tree, range, node)
      const address = own && addressOf(state, own)
      if (address) return { range: EditorSelection.range(address.from, address.to) }
      let { from, to } = range
      if (range.empty && begins === 'text') ({ from, to } = state.wordAt(range.head) ?? range)
      const selected = state.sliceDoc(from, to)
      from += selected.length - selected.trimStart().length
      to = Math.max(from, to - (selected.length - selected.trimEnd().length))
      const text = selected.trim()
      const target = addressIn(text)
      const insert = target
        ? `${open}](${linkTarget(target)})`
        : `${open}${escapeBrackets(text)}]()`
      const cursor = (text ? !target : begins === 'address')
        ? from + insert.length - 1
        : from + open.length
      return { changes: { from, to, insert }, range: EditorSelection.cursor(cursor) }
    })
    return { ...spec, scrollIntoView: true, userEvent: 'input.format' }
  }

export const insertLink = insert({ node: 'Link', open: '[', addressIn, begins: 'text' })

export const insertImage = insert({
  node: 'Image',
  open: '![',
  addressIn: imageIn,
  begins: 'address',
})
