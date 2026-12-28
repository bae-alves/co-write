import { fileKind, isDiagram, type DiagramKind } from '@co-write/shared'
import type { Root } from 'hast'
import { classesOf, eachElement, textOf } from './hast'

export const DIAGRAM_NAMES: Readonly<Record<DiagramKind, string>> = {
  mermaid: 'Mermaid diagram',
  plantuml: 'PlantUML diagram',
}

/** For the screen, or for paper. */
export type DiagramTheme = 'dark' | 'light'

/** A diagram as an image. */
export interface Drawing {
  readonly url: string
  readonly width: number
  readonly height: number
}

/**
 * Turns code blocks that hold a diagram into `<cw-diagram kind source>`, for the view to have
 * drawn. Runs after sanitizing, which drops elements it doesn't know.
 */
export const rehypeDiagrams = () => (tree: Root) =>
  eachElement(tree, (block) => {
    const [code] = block.children
    if (block.tagName !== 'pre' || !code) return
    // Named like the extensions of diagram files.
    const [, language = ''] = /^language-(.+)$/.exec(classesOf(code)[0] ?? '') ?? []
    const kind = fileKind(`diagram.${language}`)
    const source = textOf(code).replace(/\n$/, '')
    if (!isDiagram(kind) || source.trim() === '') return
    block.tagName = 'cw-diagram'
    block.properties = { ...block.properties, kind, source } // keeps its `data-line`
    block.children = []
  })
