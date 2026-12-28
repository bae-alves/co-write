import { toHtml } from 'hast-util-to-html'
import { describe, expect, it } from 'vitest'
import { blockLines, headingsIn, headingsOf, lineOfId, renderMarkdown } from './markdown'

const html = (markdown: string) => toHtml(renderMarkdown(markdown))

describe('math', () => {
  const isMath = (markdown: string) => html(markdown).includes('class="katex')

  it('renders inline and display math, with MathML for screen readers', () => {
    expect(html('so $x^2$ is')).toContain('class="katex"')
    const display = html('$$\n\\int_0^1 x\\,dx\n$$')
    expect(display).toContain('katex-display')
    expect(display).toContain('<math')
  })

  it('draws a `math` code block as a formula, as GitHub does', () => {
    const markdown = 'a\n\n```math\nx < 1\n```\n\nb'
    expect(html(markdown)).toContain('katex-display')
    expect(html(markdown)).not.toContain('<code')
    expect(blockLines(renderMarkdown(markdown))).toEqual([1, 3, 7])
  })

  it('survives halves of characters, which a damaged file can have', () => {
    expect(html('$\\text{\udc00\udc00}$ and more')).toContain('and more')
  })

  it('keeps the source line of a display formula', () => {
    expect(blockLines(renderMarkdown('a\n\n$$\nx\n$$\n\nb'))).toEqual([1, 3, 7])
  })

  it('knows on which line the block with an id is', () => {
    const tree = renderMarkdown('# One\n\ntext[^1]\n\n> quoted\n>\n> ## Two\n\n[^1]: A note.')
    expect(lineOfId(tree, 'one')).toBe(1)
    expect(lineOfId(tree, 'two')).toBe(5)
    expect(lineOfId(tree, 'fnref-1')).toBe(3)
    expect(lineOfId(tree, 'fn-1')).toBeNull() // the list of footnotes is nowhere in the source
    expect(lineOfId(tree, 'three')).toBeNull()
  })

  it.each([
    'it costs $5 and $10',
    'between $5 and $6, or $7',
    'a $ b $ c',
    'from US$ 5 to US$ 6',
    'just one $ here',
    '`$x$`',
    '\\$x\\$',
  ])('leaves %s alone', (markdown) => {
    expect(isMath(markdown)).toBe(false)
  })

  it('keeps the formatting between two prices', () => {
    expect(html('from $5 for **this** to $10')).toContain(
      'from $5 for <strong>this</strong> to $10',
    )
  })

  it.each(['$x$', '$x$, $y$', '($x$)', '$5$', '$a b$', '$$x$$ inline', '$x$-axis'])(
    'takes %s for math',
    (markdown) => {
      expect(isMath(markdown)).toBe(true)
    },
  )

  it('shows a formula with a mistake in red instead of failing', () => {
    const out = html('before $\\frac{1$ after')
    expect(out).toContain('katex-error')
    expect(out).toContain('after')
  })

  it('never lets a formula link, load or run anything', () => {
    const out = html(
      '$\\href{javascript:alert(1)}{x}$ $\\includegraphics{https://evil.example/x.png}$ $\\htmlData{x=y}{z}$',
    )
    expect(out).not.toMatch(/<a[\s>]/)
    expect(out).not.toContain('<img')
    expect(out).not.toContain('data-x')
  })

  it('stops runaway macros', () => {
    const started = performance.now()
    html('$\\def\\a{\\a\\a}\\a$')
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

describe('renderMarkdown', () => {
  it('renders CommonMark and GFM', () => {
    const out = html(
      '# Title\n\n**bold** ~~gone~~\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n',
    )
    expect(out).toContain('<h1 id="user-content-title" data-line="1">Title</h1>')
    expect(out).toContain('<strong>bold</strong>')
    expect(out).toContain('<del>gone</del>')
    expect(out).toContain('<table')
    expect(out).toContain('type="checkbox"')
  })

  it('drops raw HTML, scripts and event handlers', () => {
    const out = html('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\n<b>raw</b>')
    expect(out).not.toContain('<script')
    expect(out).not.toContain('onerror')
    expect(out).not.toContain('<img')
    expect(out).not.toContain('<b>')
  })

  it('neutralizes javascript: links', () => {
    const out = html('[click](javascript:alert(1)) [ok](https://example.com)')
    expect(out).not.toContain('javascript:')
    expect(out).toContain('href="https://example.com"')
  })

  it('gives headings GitHub-style ids that cannot clash with the page', () => {
    const out = html('# Hello, World!\n\n## Hello, World!\n\n## Olá você\n')
    expect(out).toContain('id="user-content-hello-world"')
    expect(out).toContain('id="user-content-hello-world-1"')
    expect(out).toContain('id="user-content-olá-você"')
  })

  it('lists the headings with the ids they have in the preview', () => {
    const markdown = [
      '---',
      'title: x',
      '---',
      '# Olá *você* & `eu`',
      '',
      'a',
      'Two lines',
      '---',
      '> ### In a quote, $x$ for $5',
      '# Olá você & eu',
      '```',
      '# no',
      '```',
    ].join('\n')
    const found = headingsOf(markdown)
    expect(found).toEqual([
      { id: 'olá-você--eu', text: 'Olá você & eu', level: 1, line: 4 },
      { id: 'atwo-lines', text: 'a Two lines', level: 2, line: 6 },
      { id: 'in-a-quote-x-for-5', text: 'In a quote, x for $5', level: 3, line: 9 },
      { id: 'olá-você--eu-1', text: 'Olá você & eu', level: 1, line: 10 },
    ])
    for (const { id } of found) expect(html(markdown)).toContain(`id="user-content-${id}"`)
  })

  it('lists the headings of what it rendered as those of the source', () => {
    const markdown = [
      '---',
      'title: x',
      '---',
      '# The `code` & $x^2$ law',
      '',
      '> ## User content',
      '>',
      '> text[^1]',
      '',
      '- # in a list',
      '',
      '## user-content-odd $\\badmacro{$',
      '',
      '[^1]: note',
    ].join('\n')
    const found = headingsIn(renderMarkdown(markdown))
    expect(found).toEqual(headingsOf(markdown))
    expect(found.map(({ text, line }) => [text, line])).toEqual([
      ['The code & x^2 law', 4],
      ['User content', 6],
      ['in a list', 10],
      ['user-content-odd \\badmacro{', 12],
    ])
  })

  it('links footnotes to ids that exist, prefixed only once', () => {
    const out = html('text[^1]\n\n[^1]: note\n')
    expect(out).toContain('id="user-content-fn-1"')
    expect(out).toContain('href="#fn-1"')
    expect(out).not.toContain('user-content-user-content')
  })

  it('shows flat front matter as a table', () => {
    const out = html('---\ntitle: Notes\ntags: [a, b]\n---\n\n# Body\n')
    expect(out).toContain('<table class="front-matter" data-line="1">')
    expect(out).toContain('<th>title</th><td>Notes</td>')
    expect(out).toContain('<th>tags</th><td>[a, b]</td>')
    expect(out).not.toContain('<hr')
    expect(blockLines(renderMarkdown('---\na: 1\n---\n\n# Body\n'))).toEqual([1, 5])
  })

  it('shows other front matter as the YAML it is', () => {
    const out = html('---\nauthor:\n  name: <b>Ana</b>\n---\n')
    expect(out).toContain('<pre class="front-matter" data-line="1"><code class="language-yaml">')
    expect(out).toContain('name: &#x3C;b>Ana')
  })

  it('leaves out empty front matter, and dashes that are not front matter', () => {
    expect(html('---\n---\n\ntext')).toBe('<p data-line="4">text</p>')
    expect(html('text\n\n---\n\nmore')).toContain('<hr')
  })

  it('records the source line of each top-level block', () => {
    expect(blockLines(renderMarkdown('# a\n\npara\n\n\n- item\n'))).toEqual([1, 3, 6])
  })
})
