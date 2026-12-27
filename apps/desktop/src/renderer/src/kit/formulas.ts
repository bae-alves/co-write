import type { Element, ElementContent, Root } from 'hast'
import rehypeKatex from 'rehype-katex'
import { unified } from 'unified'
import { classesOf, replaceElements, textOf } from './hast'

/** `pre > code.math-display`, which is what remark-math makes of `$$` on lines of their own. */
export const isDisplayFormula = ({ tagName, children }: Element): boolean =>
  tagName === 'pre' && classesOf(children[0]).includes('math-display')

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
