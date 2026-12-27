// @vitest-environment jsdom
import { EXPORT_CSP } from '@co-write/shared'
import { describe, expect, it } from 'vitest'
import { exportPage, partsOf, type PageParts } from './export-page'
import { renderMarkdown } from './markdown'

const nothing: PageParts = {
  title: 'Notes',
  css: 'p{margin:0}',
  diagram: () => null,
  image: () => null,
}
const html = (markdown: string, parts: Partial<PageParts> = {}) =>
  exportPage(renderMarkdown(markdown), { ...nothing, ...parts })
const page = (markdown: string, parts?: Partial<PageParts>) =>
  new DOMParser().parseFromString(html(markdown, parts), 'text/html')
const body = (markdown: string, parts?: Partial<PageParts>) =>
  page(markdown, parts).querySelector('article')!

describe('exportPage', () => {
  it('makes a page that stands on its own and may load nothing', () => {
    const { doctype, head, characterSet, title } = page('# Olá', { title: 'A <b> & “c”' })
    expect(doctype?.name).toBe('html')
    expect(characterSet).toBe('UTF-8')
    expect(title).toBe('A <b> & “c”')
    const [first, second] = head.querySelectorAll('meta')
    expect(first!.getAttribute('charset')).toBe('utf-8')
    expect(second!.httpEquiv).toBe('Content-Security-Policy')
    expect(second!.content).toBe(EXPORT_CSP)
    expect(head.querySelector('style')!.textContent).toBe('p{margin:0}')
  })

  it('styles the document as the preview does', () => {
    const article = body('**b** `c`\n\n- [x] done')
    expect(article.className).toBe('prose-wolfrose')
    expect(article.querySelector('strong')!.textContent).toBe('b')
  })

  it('never has a script, or anything that loads', () => {
    const source = [
      '<script>alert(1)</script><img src=x onerror=alert(1)>',
      '[x](javascript:alert(1)) ![](https://example.org/a.png) ![](b.png)',
      '```svg\n<svg><script>alert(1)</script></svg>\n```',
    ].join('\n\n')
    const { documentElement } = page(source)
    expect(documentElement.querySelector('script, iframe, link, object, [onerror]')).toBeNull()
    expect(documentElement.querySelector('[href^="javascript"]')).toBeNull()
    for (const { src } of documentElement.querySelectorAll('img')) expect(src).toMatch(/^data:/)
  })

  it('leaves what is only for the preview out', () => {
    const article = body('# A\n\n- [ ] task')
    expect(article.innerHTML).not.toContain('data-')
    const box = article.querySelector('input')!
    expect([box.type, box.disabled, box.getAttribute('aria-label')]).toEqual([
      'checkbox',
      true,
      'task',
    ])
  })

  it('has links that lead to headings and footnotes without the app', () => {
    const article = body('# Été 1\n\n[up](#été-1) and[^n]\n\n[^n]: note')
    const leadsTo = (link: Element) =>
      article.querySelector(`[id="${decodeURIComponent(link.getAttribute('href')!.slice(1))}"]`)
    const links = [...article.querySelectorAll('a')]
    expect(links).toHaveLength(3)
    expect(links.map((link) => leadsTo(link)?.tagName)).toEqual(['H1', 'LI', 'A'])
    const [, reference] = links
    expect(article.querySelector(`#${reference!.getAttribute('aria-describedby')}`)).not.toBeNull()
  })

  it('writes formulas as MathML only', () => {
    const article = body('$x^2$ and\n\n$$\n\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}\n$$')
    expect(article.querySelector('.katex-html, .katex')).toBeNull()
    const [inline, display] = article.querySelectorAll('math')
    expect(inline!.querySelector('msup')!.textContent).toBe('x2')
    expect(display!.getAttribute('display')).toBe('block')
    expect(display!.querySelectorAll('mtd')).toHaveLength(4)
    expect(display!.namespaceURI).toBe('http://www.w3.org/1998/Math/MathML')
  })

  it('keeps the message of a formula with an error', () => {
    expect(body('$\\frac{1$').textContent).toContain('\\frac{1')
  })

  it('shows diagrams as images, and those that can’t be drawn as their text', () => {
    const source = '```mermaid\ngraph TD\n```\n\n```puml\nA -> <B>\n```'
    const article = body(source, {
      diagram: (kind) =>
        kind === 'mermaid' ? { url: 'data:image/svg+xml,x', width: 30, height: 20 } : null,
    })
    const [image, ...more] = article.querySelectorAll('img')
    expect(more).toEqual([])
    expect([image!.src, image!.width, image!.height, image!.alt]).toEqual([
      'data:image/svg+xml,x',
      30,
      20,
      'Mermaid diagram',
    ])
    expect(article.querySelector('pre code')!.textContent).toBe('A -> <B>')
    expect(article.querySelector('cw-diagram')).toBeNull()
  })

  it('holds the images of the folder', () => {
    const article = body('![a "cat"](img/cat.png "Tom")', {
      image: (src) => (src === 'img/cat.png' ? 'data:image/png;base64,AA' : null),
    })
    const image = article.querySelector('img')!
    expect([image.src, image.alt, image.title]).toEqual([
      'data:image/png;base64,AA',
      'a "cat"',
      'Tom',
    ])
  })

  it('links to images from the web', () => {
    const article = body('![A cat](https://example.org/cat.png) ![](https://example.org/dog.png)')
    const links = [...article.querySelectorAll('a')]
    expect(links.map(({ href, textContent }) => [href, textContent])).toEqual([
      ['https://example.org/cat.png', 'A cat (example.org)'],
      ['https://example.org/dog.png', 'dog.png (example.org)'],
    ])
    expect(body('![](https://example.org/?id=1)').textContent).toBe('example.org')
    const inLink = body('[**![A cat](https://example.org/cat.png)**](https://example.com/)')
    expect(inLink.querySelectorAll('a')).toHaveLength(1)
    expect(inLink.querySelector('a')!.textContent).toBe('A cat (example.org)')
  })

  it('says which image is missing', () => {
    expect(body('![A cat](gone.png) and ![](img/lost.png)').textContent).toBe('A cat and lost.png')
  })

  it('leaves the tree alone: the preview goes on showing it', () => {
    const tree = renderMarkdown('# A\n\n$x$\n\n![](a.png)\n\n```mermaid\nx\n```')
    const before = JSON.stringify(tree)
    exportPage(tree, nothing)
    expect(JSON.stringify(tree)).toBe(before)
  })
})

describe('partsOf', () => {
  it('names every diagram and image once', () => {
    const source =
      '![](a.png) ![](b.svg) ![x](a.png) ![](https://example.org/c.png)\n\n' +
      '```mermaid\nx\n```\n\n> ```mermaid\n> x\n> ```\n\n```puml\nx\n```\n\n```svg\n<svg/>\n```'
    expect(partsOf(renderMarkdown(source))).toEqual({
      images: ['a.png', 'b.svg'],
      diagrams: [
        { kind: 'mermaid', source: 'x' },
        { kind: 'plantuml', source: 'x' },
      ],
    })
    expect(partsOf(renderMarkdown('text'))).toEqual({ images: [], diagrams: [] })
  })
})
