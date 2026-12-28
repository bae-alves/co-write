import { toHtml } from 'hast-util-to-html'
import stylesheet from 'katex/dist/katex.min.css?raw'
import { expect, it } from 'vitest'
import { renderMarkdown } from './markdown'

/** What KaTeX calls kinds of symbols. They are for spacing and never have a style. */
const KINDS = ['mord', 'mopen', 'mclose', 'mtight']

/**
 * The HTML comes from the KaTeX that rehype-katex brings, the stylesheet from ours. The names
 * change between versions, so a formula falls apart if these are two (see pnpm-workspace.yaml).
 */
it('draws formulas with the class names that the stylesheet has', () => {
  const html = toHtml(renderMarkdown('$$\n\\frac{\\sqrt{x}}{y_1^2}\n$$'))
  const used = [...html.matchAll(/class="([^"]*)"/g)].flatMap(([, names]) => names!.split(' '))
  const styled = (name: string) => new RegExp(`\\.${name}(?![\\w-])`).test(stylesheet)
  expect(used.filter((name) => !styled(name) && !KINDS.includes(name))).toEqual([])
})
