import type { Element, ElementContent, Root } from 'hast'
import rehypeKatex from 'rehype-katex'
import { unified } from 'unified'

const hasClass = (node: ElementContent | undefined, name: string): boolean =>
  node?.type === 'element' && [node.properties['className']].flat().includes(name)

/** `pre > code.math-display`, which is what remark-math makes of `$$` on lines of their own. */
export const isDisplayFormula = ({ tagName, children }: Element): boolean =>
  tagName === 'pre' && hasClass(children[0], 'math-display')

const isFormula = (node: Element): boolean =>
  hasClass(node, 'math-inline') || isDisplayFormula(node)

const textOf = (node: ElementContent): string =>
  node.type === 'text' ? node.value : 'children' in node ? node.children.map(textOf).join('') : ''

/** `trust: false` keeps links, images and HTML attributes out of formulas. */
const katex = unified()
  .use(rehypeKatex, { trust: false, strict: 'ignore', maxSize: 50, maxExpand: 1000 })
  .freeze()

const renderWithKatex = (formula: Element): ElementContent[] =>
  (katex.runSync({ type: 'root', children: [formula] }) as Root).children as ElementContent[]

/**
 * Renders formulas with KaTeX. That is slow and most formulas stay the same between two versions
 * of a document, so each run reuses what the previous one rendered.
 */
export function rehypeFormulas(render: (formula: Element) => ElementContent[] = renderWithKatex) {
  let known = new Map<string, ElementContent[]>()
  return (tree: Root): void => {
    const current = new Map<string, ElementContent[]>()
    const visit = (parent: Element | Root) => {
      parent.children = (parent.children as ElementContent[]).flatMap((node) => {
        if (node.type !== 'element') return [node]
        if (!isFormula(node)) {
          visit(node)
          return [node]
        }
        const key = `${node.tagName} ${textOf(node)}`
        const rendered = current.get(key) ?? known.get(key) ?? render(node)
        current.set(key, rendered)
        return rendered
      })
    }
    visit(tree)
    known = current
  }
}
