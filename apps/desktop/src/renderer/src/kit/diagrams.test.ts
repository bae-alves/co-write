import type { Element, Root } from 'hast'
import { describe, expect, it } from 'vitest'
import { eachElement } from './hast'
import { renderMarkdown } from './markdown'

function diagramsOf(tree: Root): Element['properties'][] {
  const found: Element['properties'][] = []
  eachElement(tree, (element) => {
    if (element.tagName === 'cw-diagram') found.push(element.properties)
  })
  return found
}
const fence = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``

describe('diagrams in Markdown', () => {
  it('are taken from code blocks, with the line they start on', () => {
    const tree = renderMarkdown(`# Hi\n\n${fence('mermaid', 'flowchart LR\n  A --> B')}`)
    expect(diagramsOf(tree)).toEqual([
      { kind: 'mermaid', source: 'flowchart LR\n  A --> B', dataLine: 3 },
    ])
    // The code itself is gone.
    expect(JSON.stringify(tree)).not.toContain('"pre"')
  })

  it.each([
    ['mermaid', 'mermaid'],
    ['Mermaid', 'mermaid'],
    ['plantuml', 'plantuml'],
    ['puml', 'plantuml'],
  ])('are recognised by the language %s', (language, kind) => {
    expect(diagramsOf(renderMarkdown(fence(language, 'x')))).toEqual([
      { kind, source: 'x', dataLine: 1 },
    ])
  })

  it('may be anywhere in the document', () => {
    const [diagram] = diagramsOf(renderMarkdown('- item\n\n  ```puml\n  A -> B\n  ```\n'))
    expect(diagram).toEqual({ kind: 'plantuml', source: 'A -> B' })
  })

  it.each([
    ['other languages', fence('js', 'mermaid')],
    ['blocks without a language', fence('', 'flowchart LR')],
    ['blocks with nothing in them yet', fence('mermaid', '  ')],
    ['indented code', '    mermaid'],
    ['inline code', '`mermaid`'],
    ['HTML', '<cw-diagram kind="mermaid" source="x"></cw-diagram>'],
    ['names every object has', fence('constructor', 'x')],
  ])('are not made from %s', (_what, markdown) => {
    expect(diagramsOf(renderMarkdown(markdown))).toEqual([])
  })
})
