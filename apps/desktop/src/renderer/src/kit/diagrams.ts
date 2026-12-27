import type { Root } from 'hast'
import { classesOf, eachElement, textOf } from './hast'

export type DiagramKind = 'mermaid' | 'plantuml'

/** A diagram as an image. */
export interface Drawing {
  readonly url: string
  readonly width: number
  readonly height: number
}

/** The languages of code blocks that are diagrams. */
const LANGUAGES: ReadonlyMap<string, DiagramKind> = new Map([
  ['language-mermaid', 'mermaid'],
  ['language-plantuml', 'plantuml'],
  ['language-puml', 'plantuml'],
])

/**
 * Turns code blocks that hold a diagram into `<cw-diagram kind source>`, for the view to have
 * drawn. Runs after sanitizing, which drops elements it doesn't know.
 */
export const rehypeDiagrams = () => (tree: Root) =>
  eachElement(tree, (block) => {
    const [code] = block.children
    if (block.tagName !== 'pre' || !code) return
    const [kind] = classesOf(code).flatMap((name) => LANGUAGES.get(name.toLowerCase()) ?? [])
    const source = textOf(code).replace(/\n$/, '')
    if (!kind || source.trim() === '') return
    block.tagName = 'cw-diagram'
    block.properties = { ...block.properties, kind, source } // keeps its `data-line`
    block.children = []
  })
