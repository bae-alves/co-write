import type { Element, ElementContent, Root } from 'hast'
import rehypeKatex from 'rehype-katex'
import { unified } from 'unified'
import { classesOf, eachElement, replaceElements, textOf } from './hast'

/** What remark-math makes of `$$` on lines of their own, and a code block in the language `math`. */
export const isDisplayFormula = ({ tagName, children }: Element): boolean =>
  tagName === 'pre' &&
  classesOf(children[0]).some((name) => name === 'math-display' || name === 'language-math')

const keyOf = (node: Element): string | null =>
  classesOf(node).includes('math-inline') || isDisplayFormula(node)
    ? `${node.tagName} ${textOf(node)}`
    : null

/** `trust: false` keeps links, images and HTML attributes out of formulas. */
const katex = unified()
  .use(rehypeKatex, { trust: false, strict: 'ignore', maxSize: 50, maxExpand: 1000 })
  .freeze()

const renderWithKatex = (formula: Element): ElementContent[] =>
  (katex.runSync({ type: 'root', children: [formula] }) as Root).children as ElementContent[]

/** Renders formulas with KaTeX. */
export const rehypeFormulas = (render = renderWithKatex) => replaceElements(keyOf, render)

/** The source of a formula that KaTeX rendered as `element`; null if that is something else. */
export function texOf(element: Element): string | null {
  if (!classesOf(element).includes('katex')) return null
  let tex: string | null = null
  eachElement(element, (part) => {
    if (part.tagName === 'annotation') tex = textOf(part)
  })
  return tex
}
