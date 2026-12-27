import { tags } from '@lezer/highlight'
import type { Line, MarkdownConfig } from '@lezer/markdown'

const OPEN = /^(\${2,})[^$]*$/

/**
 * How many of the quotes and items around a block `line` is still in. The parser's own blocks end by
 * it, but its types leave it out.
 */
const depthOf = (line: Line) => (line as Line & { readonly depth: number }).depth

/** Teaches the source editor `$$` on lines of their own, which the preview shows as a formula. */
export const formulaSyntax: MarkdownConfig = {
  defineNodes: [
    { name: 'Formula', block: true, style: tags.monospace },
    { name: 'FormulaMark', style: tags.processingInstruction },
  ],
  parseBlock: [
    {
      name: 'Formula',
      before: 'FencedCode',
      endLeaf: (_context, line) => OPEN.test(line.text.slice(line.pos)),
      parse: (context, line) => {
        const [, sign] = OPEN.exec(line.text.slice(line.pos)) ?? []
        if (!sign) return false
        const from = context.lineStart + line.pos
        const { depth } = context
        const marks = [context.elt('FormulaMark', from, from + sign.length)]
        while (context.nextLine() && depthOf(line) >= depth) {
          marks.push(...line.markers)
          const text = line.text.slice(line.pos).trimEnd()
          if (!/^\$+$/.test(text) || text.length < sign.length) continue
          const at = context.lineStart + line.pos
          marks.push(context.elt('FormulaMark', at, at + text.length))
          context.nextLine()
          break
        }
        context.addElement(context.elt('Formula', from, context.prevLineEnd(), marks))
        return true
      },
    },
  ],
}
