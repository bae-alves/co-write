import type { Element, Root } from 'hast'
import rehypeSanitize, { defaultSchema, type Options as Schema } from 'rehype-sanitize'
import rehypeSlug from 'rehype-slug'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import remarkRehype, { type Options as RehypeOptions } from 'remark-rehype'
import { unified } from 'unified'
import { rehypeDiagrams } from './diagrams'
import { isDisplayFormula, rehypeFormulas } from './formulas'
import { frontMatterElement } from './front-matter'
import { rehypeHighlight } from './highlight'
import { remarkPrices } from './prices'
import { rehypeSvg } from './svg'
import { rehypeTasks } from './tasks'

/** Every top-level block carries the source line it starts on, for source → preview scrolling. */
function rehypeSourceLines() {
  return (tree: Root) => {
    tree.children = tree.children.map((node) => {
      if (node.type !== 'element' || !node.position) return node
      const dataLine = node.position.start.line
      // KaTeX replaces the `pre`, so its line goes on a wrapper.
      if (isDisplayFormula(node)) {
        return { type: 'element', tagName: 'div', properties: { dataLine }, children: [node] }
      }
      return { ...node, properties: { ...node.properties, dataLine } }
    })
  }
}

/**
 * GitHub's sanitization rules (the rehype-sanitize default) plus our own `data-line`.
 * Scripts, event handlers, `javascript:` URLs, iframes, styles and raw HTML never survive.
 */
const schema: Schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] ?? []), 'dataLine'],
    // remark-math marks formulas with the last two, for KaTeX to find after sanitizing.
    code: [['className', /^language-./, 'math-inline', 'math-display']],
    pre: [...(defaultSchema.attributes?.['pre'] ?? []), ['className', 'front-matter']],
    table: [...(defaultSchema.attributes?.['table'] ?? []), ['className', 'front-matter']],
  },
}

/** What sanitizing puts before every id, so none can clash with the app's own. */
export const ID_PREFIX = 'user-content-'

const toHtml: RehypeOptions = {
  // Sanitizing adds ID_PREFIX; doing it here too would double it.
  clobberPrefix: '',
  handlers: {
    yaml(state, node: { value: string }) {
      const result = frontMatterElement(node.value)
      if (result) state.patch(node as never, result)
      return result ?? undefined
    },
  },
}

const processor = unified()
  .use(remarkParse)
  .use(remarkFrontmatter)
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkPrices)
  .use(remarkRehype, toHtml) // raw HTML in the Markdown is dropped, not passed through
  .use(rehypeSlug)
  .use(rehypeSanitize, schema)
  .use(rehypeSourceLines)
  // After sanitizing: this markup is ours, not the document's.
  .use(rehypeTasks)
  .use(rehypeFormulas)
  .use(rehypeSvg)
  .use(rehypeDiagrams)
  .use(rehypeHighlight)

/**
 * Markdown source → sanitized HTML syntax tree. Safe to run on untrusted input. Code is highlighted
 * as far as its grammars are loaded (`loadGrammars`).
 */
export function renderMarkdown(markdown: string): Root {
  return processor.runSync(processor.parse(markdown), markdown) as Root
}

/** The source lines of the rendered top-level blocks, in order. */
export function blockLines(tree: Root): number[] {
  return tree.children
    .filter((node): node is Element => node.type === 'element')
    .map((node) => Number(node.properties['dataLine']))
    .filter((line) => Number.isFinite(line))
}
