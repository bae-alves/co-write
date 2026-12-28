import { EXPORT_CSP, type DiagramKind } from '@co-write/shared'
import type { Element, ElementContent, Properties, Root } from 'hast'
import { toHtml } from 'hast-util-to-html'
import { DIAGRAM_NAMES, type Drawing } from './diagrams'
import { classesOf, eachElement } from './hast'
import { fileName, remoteHost } from './links'
import { ID_PREFIX } from './markdown'

export interface PageParts {
  readonly title: string
  readonly css: string
  /** Null if it can't be drawn. */
  readonly diagram: (kind: DiagramKind, source: string) => Drawing | null
  /** The `data:` address of an image of the folder, by what the document calls it; null if there is none. */
  readonly image: (src: string) => string | null
}

export interface DiagramSource {
  readonly kind: DiagramKind
  readonly source: string
}

const element = (
  tagName: string,
  properties: Properties,
  children: ElementContent[] = [],
): Element => ({ type: 'element', tagName, properties, children })
const text = (value: string): ElementContent => ({ type: 'text', value })

/** What `rehypeDiagrams` made the element of. */
const diagramOf = ({ tagName, properties }: Element): DiagramSource | null =>
  tagName === 'cw-diagram'
    ? { kind: properties['kind'] as DiagramKind, source: String(properties['source']) }
    : null

/** What the document calls the image, unless that holds it already. */
const imageOf = ({ tagName, properties }: Element): string | null => {
  const src = tagName === 'img' ? String(properties['src'] ?? '') : null
  return src?.startsWith('data:') ? null : src
}

/** What has to be drawn and read for `exportPage`, everything once. */
export function partsOf(tree: Root): { images: string[]; diagrams: DiagramSource[] } {
  const images = new Set<string>()
  const diagrams = new Map<string, DiagramSource>()
  eachElement(tree, (node) => {
    const image = imageOf(node)
    if (image && !remoteHost(image)) images.add(image)
    const diagram = diagramOf(node)
    if (diagram) diagrams.set(`${diagram.kind}\n${diagram.source}`, diagram)
  })
  return { images: [...images], diagrams: [...diagrams.values()] }
}

const ID_PROPERTIES = ['id', 'name', 'ariaDescribedBy', 'ariaLabelledBy']

/** Without what only the preview uses, and with the ids as the links name them. */
function publicProperties(properties: Properties): Properties {
  const unprefixed = (value: string) =>
    value.startsWith(ID_PREFIX) ? value.slice(ID_PREFIX.length) : value
  return Object.fromEntries(
    Object.entries(properties)
      .filter(([name]) => name !== 'dataLine' && name !== 'dataTask')
      .map(([name, value]) => {
        if (!ID_PROPERTIES.includes(name)) return [name, value]
        return [name, [value].flat().map((id) => unprefixed(String(id)))]
      }),
  )
}

function firstOf(tagName: string, parent: Element): Element | null {
  let found: Element | null = null
  eachElement(parent, (node) => {
    if (node.tagName === tagName) found ??= node
  })
  return found
}

/**
 * A rendered document as one HTML file that needs no other, runs nothing and loads nothing.
 * Leaves `tree` as it is.
 */
export function exportPage(tree: Root, { title, css, diagram, image }: PageParts): string {
  const drawn = ({ kind, source }: DiagramSource): Element => {
    const drawing = diagram(kind, source)
    if (!drawing) return element('pre', {}, [element('code', {}, [text(source)])])
    const { url: src, width, height } = drawing
    return element('p', {}, [element('img', { src, width, height, alt: DIAGRAM_NAMES[kind] })])
  }

  const picture = (node: Element, src: string, inLink: boolean): ElementContent => {
    const { alt } = node.properties
    const host = remoteHost(src)
    if (host) {
      const name = alt || fileName(new URL(src).pathname)
      const label = text(name ? `${name} (${host})` : host)
      return inLink ? label : element('a', { href: src }, [label])
    }
    const data = image(src)
    if (!data) return text(String(alt || fileName(src)))
    return { ...node, properties: { ...node.properties, src: data } }
  }

  const convert = (node: ElementContent, inLink: boolean): ElementContent => {
    if (node.type !== 'element') return node
    const source = diagramOf(node)
    if (source) return drawn(source)
    const src = imageOf(node)
    if (src !== null) return picture(node, src, inLink)
    // KaTeX writes a formula twice: for its own fonts, and as MathML.
    const formula = classesOf(node).includes('katex') ? firstOf('math', node) : null
    if (formula) return formula
    return {
      ...node,
      properties: publicProperties(node.properties),
      children: node.children.map((child) => convert(child, inLink || node.tagName === 'a')),
    }
  }

  const content = tree.children.flatMap((node) =>
    node.type === 'doctype' ? [] : [convert(node, false)],
  )
  return toHtml([
    { type: 'doctype' },
    element('html', {}, [
      element('head', {}, [
        element('meta', { charSet: 'utf-8' }),
        element('meta', { httpEquiv: ['Content-Security-Policy'], content: EXPORT_CSP }),
        element('meta', { name: 'viewport', content: 'width=device-width' }),
        element('title', {}, [text(title)]),
        element('style', {}, [text(css)]),
      ]),
      element('body', {}, [element('article', { className: ['prose-wolfrose'] }, content)]),
    ]),
  ])
}
