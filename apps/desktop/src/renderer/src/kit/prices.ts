import type { PhrasingContent, Root } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import type { VFile } from 'vfile'

const inline = unified().use(remarkParse).use(remarkGfm)

/** The `$…$` source of something that is no formula, as the ordinary text it was meant to be. */
function asText(source: string): PhrasingContent[] {
  const [, before = '', body = '', after = ''] = /^\$(\s*)(.*?)(\s*)\$$/s.exec(source) ?? []
  const [block] = inline.parse(body).children
  const content: PhrasingContent[] =
    block?.type === 'paragraph' ? block.children : [{ type: 'text', value: body }]
  return [{ type: 'text', value: '$' + before }, ...content, { type: 'text', value: after + '$' }]
}

/**
 * “It costs $5 and $10” is no formula. Pandoc's rule: the opening `$` has no space after it, and
 * the closing one has no space before it and no digit after it. `$$…$$` is always math.
 */
export function remarkPrices() {
  return (tree: Root, file: VFile) => {
    const text = String(file)
    const visit = (parent: { children: unknown[] }) => {
      const children = parent.children as (PhrasingContent & { children?: unknown[] })[]
      parent.children = children.flatMap((node) => {
        if (node.children) visit(node as { children: unknown[] })
        const start = node.position?.start.offset
        const end = node.position?.end.offset
        if (node.type !== 'inlineMath' || start === undefined || end === undefined) return [node]
        const source = text.slice(start, end)
        const price = /^\$\s|\s\$$/.test(source) || /\d/.test(text.charAt(end))
        return price && !source.startsWith('$$') ? asText(source) : [node]
      })
    }
    visit(tree)
  }
}
