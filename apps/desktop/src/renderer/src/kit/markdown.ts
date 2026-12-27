import type { Element, Root } from 'hast'
import rehypeSanitize, { defaultSchema, type Options as Schema } from 'rehype-sanitize'
import rehypeSlug from 'rehype-slug'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import remarkRehype, { type Options as RehypeOptions } from 'remark-rehype'
import { unified } from 'unified'
import { frontMatterElement } from './front-matter'

/** Every top-level block carries the source line it starts on, for source → preview scrolling. */
function rehypeSourceLines() {
  return (tree: Root) => {
    for (const node of tree.children) {
      if (node.type === 'element' && node.position) {
        node.properties = { ...node.properties, dataLine: node.position.start.line }
      }
    }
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
  .use(remarkRehype, toHtml) // raw HTML in the Markdown is dropped, not passed through
  .use(rehypeSlug)
  .use(rehypeSanitize, schema)
  .use(rehypeSourceLines)

/** Markdown source → sanitized HTML syntax tree. Pure; safe to run on untrusted input. */
export function renderMarkdown(markdown: string): Root {
  return processor.runSync(processor.parse(markdown)) as Root
}

/** The source lines of the rendered top-level blocks, in order. */
export function blockLines(tree: Root): number[] {
  return tree.children
    .filter((node): node is Element => node.type === 'element')
    .map((node) => Number(node.properties['dataLine']))
    .filter((line) => Number.isFinite(line))
}
