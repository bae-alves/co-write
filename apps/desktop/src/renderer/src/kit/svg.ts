import type { Element, Root } from 'hast'
import { classesOf, eachElement, textOf } from './hast'

/** Of an SVG written in the document itself, in characters. */
export const MAX_INLINE_SVG = 2 * 1024 * 1024

/** What may come before the `<svg>` tag. Matched piece by piece: as one pattern it could backtrack for ages. */
const PROLOGUE = /\s+|<\?[^]*?\?>|<!--[^]*?-->|<!doctype[^>]*>/iy
const SVG_TAG = /<svg(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/y

/**
 * An address that shows `source` as an image, where its scripts don't run and nothing is loaded
 * from elsewhere. Null if it isn't an SVG, or not finished yet.
 */
export function svgDataUrl(source: string): string | null {
  if (source.length > MAX_INLINE_SVG) return null
  let start = (PROLOGUE.lastIndex = 0)
  while (PROLOGUE.test(source)) start = PROLOGUE.lastIndex
  SVG_TAG.lastIndex = start
  const [tag] = SVG_TAG.exec(source) ?? []
  if (!tag) return null
  // Pages leave the namespace out, but an image without it stays empty.
  const svg = /\sxmlns\s*=/.test(tag)
    ? source
    : `${source.slice(0, start)}<svg xmlns="http://www.w3.org/2000/svg"${source.slice(start + 4)}`
  return `data:image/svg+xml,${encodeURIComponent(svg.toWellFormed())}`
}

/** Shows ```svg code blocks as images. Runs after sanitizing, which drops `data:` addresses. */
export const rehypeSvg = () => (tree: Root) =>
  eachElement(tree, (block) => {
    const [code] = block.children
    if (block.tagName !== 'pre' || !code || !classesOf(code).includes('language-svg')) return
    const src = svgDataUrl(textOf(code))
    if (!src) return
    const image: Element = {
      type: 'element',
      tagName: 'img',
      properties: { src, alt: 'SVG image' },
      children: [],
    }
    block.tagName = 'p' // which keeps its `data-line`
    block.children = [image]
  })
