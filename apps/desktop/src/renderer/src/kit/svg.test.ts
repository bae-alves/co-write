// @vitest-environment jsdom
import type { Element, Root } from 'hast'
import { describe, expect, it } from 'vitest'
import { blockLines, renderMarkdown } from './markdown'
import { drawSvg, MAX_INLINE_SVG, svgDataUrl } from './svg'
import { eachElement } from './hast'

const elements = (tree: Root, tagName: string): Element[] => {
  const found: Element[] = []
  eachElement(tree, (element) => {
    if (element.tagName === tagName) found.push(element)
  })
  return found
}
const drawing =
  '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><title>é</title></svg>'
const fence = (source: string, info = 'svg') => `text\n\n\`\`\`${info}\n${source}\n\`\`\`\n`
const sourceOf = (image: Element | undefined): string =>
  decodeURIComponent(String(image?.properties['src']).replace(/^data:image\/svg\+xml,/, ''))

describe('svg code blocks', () => {
  it('become images that keep their place in the source', () => {
    const tree = renderMarkdown(fence(drawing))
    const [image] = elements(tree, 'img')
    expect(sourceOf(image).trim()).toBe(drawing)
    expect(elements(tree, 'pre')).toEqual([])
    expect(blockLines(tree)).toEqual([1, 3])
  })

  it('work without a namespace, as copied from a web page', () => {
    expect(svgDataUrl('<svg width="9"><g/></svg>')).toBe(
      `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="9"><g/></svg>')}`,
    )
    expect(svgDataUrl('<!-- a <svg> --><svg\nwidth="9"/>')).toContain(
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"\nwidth="9"/>'),
    )
  })

  it('wait for the opening tag to be finished', () => {
    expect(svgDataUrl('<svg')).toBeNull()
    expect(svgDataUrl('<svg width="9')).toBeNull()
    expect(svgDataUrl('<svgx></svgx>')).toBeNull()
    expect(
      svgDataUrl('<svg data-a=">" xmlns="http://www.w3.org/2000/svg"/>')?.match(/xmlns/g),
    ).toHaveLength(1)
  })

  it('cope with hostile input', () => {
    const started = performance.now()
    expect(svgDataUrl('<!---->'.repeat(50_000) + 'x')).toBeNull()
    expect(svgDataUrl('<svg ' + 'a="'.repeat(50_000))).toBeNull()
    expect(performance.now() - started).toBeLessThan(1000)
    expect(svgDataUrl('<svg>\ud800</svg>')).toContain(encodeURIComponent('\ufffd'))
  })

  it('never put what is in them on the page', () => {
    const tree = renderMarkdown(
      fence('<svg onload="x()"><script>x()</script><image href="https://a.example/b.png"/></svg>'),
    )
    for (const name of ['svg', 'script', 'image']) expect(elements(tree, name)).toEqual([])
    expect(elements(tree, 'img').map((image) => Object.keys(image.properties))).toEqual([
      ['src', 'alt'],
    ])
  })

  it.each([
    ['other languages', fence(drawing, 'xml')],
    ['something else in an svg block', fence('not a drawing')],
    ['an empty block', fence('')],
    ['a block that is too large', fence(`<svg>${'x'.repeat(MAX_INLINE_SVG)}</svg>`)],
    ['inline code', `\`${drawing}\``],
    // The large one takes seconds on a busy machine.
  ])('leaves %s as code', { timeout: 30_000 }, (_name, markdown) => {
    const tree = renderMarkdown(markdown)
    expect(elements(tree, 'img')).toEqual([])
    expect(elements(tree, 'code')).toHaveLength(1)
  })
})

describe('drawSvg', () => {
  it('gives the address of a valid drawing', () => {
    expect(drawSvg(drawing)).toEqual({ url: svgDataUrl(drawing) })
    expect(drawSvg('<svg width="9"/>')).toEqual({ url: svgDataUrl('<svg width="9"/>') })
  })

  it('says what is wrong with others', () => {
    expect(drawSvg('<html/>')).toEqual({ error: 'This is not an SVG yet.' })
    expect(drawSvg('<svg>\n<g></svg>')).toEqual({ error: expect.stringMatching(/./) })
    expect(drawSvg('<svg a="1" a="2"/>')).toEqual({ error: expect.stringMatching(/./) })
  })

  it('has no limit of its own: files have theirs', () => {
    expect(drawSvg(`<svg>${'x'.repeat(MAX_INLINE_SVG)}</svg>`)).toHaveProperty('url')
  })
})
