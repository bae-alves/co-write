import { toHtml } from 'hast-util-to-html'
import { describe, expect, it } from 'vitest'
import { blockLines, renderMarkdown } from './markdown'

const html = (markdown: string) => toHtml(renderMarkdown(markdown))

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
