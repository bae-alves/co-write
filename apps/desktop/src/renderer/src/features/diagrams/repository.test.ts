// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { DiagramKind } from '@co-write/shared'
import { PRESETS, type Theme } from '@/kit/themes'
import { diagramRepository } from './repository'

const themeNamed = (id: string): Theme => PRESETS.find((theme) => theme.id === id)!
const dark = themeNamed('wolfrose-dark')
const light = themeNamed('wolfrose-light')

// The real engines draw here. jsdom has no text layout, so the letters get a size by hand.
beforeAll(() => {
  const widthOf = (text: string) => text.length * 7
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ({ measureText: (text: string) => ({ width: widthOf(text) }) }) as never,
  )
  Object.assign(SVGElement.prototype, {
    getBBox(this: SVGElement) {
      return { x: 0, y: -12, width: widthOf(this.textContent), height: 16 }
    },
  })
  // jsdom writes the namespace twice, which isn't XML. Browsers write it once.
  const serialize = XMLSerializer.prototype.serializeToString
  vi.spyOn(XMLSerializer.prototype, 'serializeToString').mockImplementation(function (
    this: XMLSerializer,
    node,
  ) {
    return serialize.call(this, node).replace(/( xmlns="[^"]*")\1/, '$1')
  })
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterAll(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(SVGElement.prototype, 'getBBox')
})

/** The SVG behind an address. */
function svgOf({ url }: { url: string }): Element {
  const [type, source = ''] = url.split(/,(.*)/s)
  expect(type).toBe('data:image/svg+xml')
  const { documentElement } = new DOMParser().parseFromString(
    decodeURIComponent(source),
    'image/svg+xml',
  )
  expect(documentElement.tagName).toBe('svg')
  return documentElement
}

const textsOf = (drawing: { url: string }) =>
  [...svgOf(drawing).querySelectorAll('text')].map((text) => text.textContent.trim())

const render = (kind: DiagramKind, source: string) => diagramRepository.render(kind, source, dark)

describe('mermaid', () => {
  it('draws a diagram as an image that knows its size', async () => {
    const drawing = await render('mermaid', 'flowchart LR\n  A[Start here] --> B')
    expect(textsOf(drawing)).toEqual(expect.arrayContaining(['Start here', 'B']))
    expect(drawing.width).toBeGreaterThan(50)
    expect(drawing.height).toBeGreaterThan(20)
    // An `<img>` takes its size from these, and a percentage is none.
    expect(svgOf(drawing).getAttribute('width')).toBe(String(drawing.width))
    expect(svgOf(drawing).getAttribute('height')).toBe(String(drawing.height))
  })

  it('leaves nothing behind in the page', async () => {
    await render('mermaid', 'sequenceDiagram\n  Alice->>Bob: Hello')
    await render('mermaid', 'nonsense').catch(() => {})
    expect(document.body.childElementCount).toBe(0)
  })

  it('says on which line the diagram is wrong', async () => {
    await expect(render('mermaid', 'flowchart TD\n  A --> B\n  B ->> C')).rejects.toThrow(
      /^Line 3: Expected /,
    )
  })

  it('says so when it does not know the kind of diagram', async () => {
    await expect(render('mermaid', 'nonsense')).rejects.toThrow(/^Line 1: .*diagram type/)
  })

  it('keeps its own colors but lets the diagram choose a theme', async () => {
    const source = 'flowchart LR\n  A --> B'
    const [own, forest] = [
      await render('mermaid', source),
      await render('mermaid', `%%{init: {"theme": "forest"}}%%\n${source}`),
    ]
    expect(decodeURIComponent(own.url)).toContain('#35262b')
    expect(decodeURIComponent(forest.url)).not.toContain('#35262b')
  })

  it('does not let the diagram turn off the safe mode', async () => {
    const drawing = await render(
      'mermaid',
      '%%{init: {"securityLevel": "loose"}}%%\nflowchart LR\n  A --> B\n  click A "javascript:alert(1)"',
    )
    expect(decodeURIComponent(drawing.url)).not.toContain('javascript:')
  })
})

describe('plantuml', () => {
  it('draws a diagram as an image that knows its size', async () => {
    const drawing = await render('plantuml', '@startuml\nAlice -> Bob : Hello\n@enduml')
    expect(textsOf(drawing)).toEqual(expect.arrayContaining(['Alice', 'Bob', 'Hello']))
    expect(svgOf(drawing).getAttribute('width')).toBe(String(drawing.width))
    expect(svgOf(drawing).getAttribute('height')).toBe(String(drawing.height))
  })

  it('needs no @startuml, which fenced blocks often leave out', async () => {
    expect(textsOf(await render('plantuml', 'Alice -> Bob : Hello'))).toContain('Hello')
  })

  it('lays out diagrams without Graphviz', async () => {
    const drawing = await render('plantuml', 'class Animal\nclass Dog\nAnimal <|-- Dog')
    expect(textsOf(drawing)).toEqual(expect.arrayContaining(['Animal', 'Dog']))
  })

  it('reports the errors it draws, with their line', async () => {
    await expect(
      render('plantuml', '@startuml\nAlice -> Bob\nthis is wrong !!\n@enduml'),
    ).rejects.toThrow('Line 3: Syntax Error? (Assumed diagram type: sequence)')
  })

  it('draws a diagram that only talks about errors', async () => {
    const drawing = await render('plantuml', 'A -> B : Syntax Error?\nB -> A : [From x (line 3) ]')
    expect(textsOf(drawing)).toContain('Syntax Error?')
  })

  it('reports kinds of diagrams it does not know', async () => {
    await expect(render('plantuml', '@startdot\ndigraph { a -> b }\n@enddot')).rejects.toThrow(
      'Diagram not supported by this release of PlantUML',
    )
    // This one it refuses instead of drawing the error, in the words of a Java program.
    await expect(render('plantuml', '@startditaa\n+-+\n+-+\n@endditaa')).rejects.toThrow(
      /^Unsupported diagram type$/,
    )
  })

  it('has its themes, emoji and icons on board', async () => {
    const plain = await render('plantuml', '@startuml\nA -> B\n@enduml')
    const themed = await render('plantuml', '@startuml\n!theme cerulean\nA -> B\n@enduml')
    expect(themed.url).not.toBe(plain.url)
    await render('plantuml', 'A -> B : <:smile:> and <&heart>')
  })

  it('does not look elsewhere for what is missing', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch')
    await expect(render('plantuml', '!include <C4/C4_Context>\nA -> B')).rejects.toThrow(
      'Line 1: cannot include <C4/C4_Context>',
    )
    await expect(render('plantuml', '!include https://a.invalid/b.puml\nA -> B')).rejects.toThrow(
      'Line 1: cannot include https://a.invalid/b.puml',
    )
    expect(fetched).not.toHaveBeenCalled()
    expect(document.querySelector('script')).toBeNull()
  })

  it('draws diagrams longer than a canvas could be', async () => {
    const messages = Array.from({ length: 400 }, (_, i) => `A -> B : message ${i}`)
    expect((await render('plantuml', messages.join('\n'))).height).toBeGreaterThan(8192)
  })
})

describe('themes', () => {
  const svgOf = async (kind: DiagramKind, source: string, theme: Theme | null) =>
    decodeURIComponent((await diagramRepository.render(kind, source, theme)).url)

  it.each([
    ['mermaid', 'graph TD; a --> b'],
    ['plantuml', 'a -> b'],
  ] as const)('%s: draws for the screen and for paper by turns', async (kind, source) => {
    const screen = await svgOf(kind, source, dark)
    const paper = await svgOf(kind, source, null)
    expect(paper).not.toBe(screen)
    expect(await svgOf(kind, source, dark)).toBe(screen)
    expect(await svgOf(kind, source, null)).toBe(paper)
  })

  it('mermaid: has the colors of the theme, whatever the page looks like', async () => {
    const source = 'graph TD; a --> b'
    for (const theme of [dark, light]) {
      const svg = await svgOf('mermaid', source, theme)
      expect(svg).toContain(theme.colors.raised)
      expect(svg).toContain(theme.colors.primary)
    }
    expect(await svgOf('mermaid', source, light)).not.toContain(dark.colors.raised)
  })

  it('plantuml: is dark for a dark theme, and as on paper for a light one', async () => {
    const source = 'a -> b'
    expect(await svgOf('plantuml', source, light)).toBe(await svgOf('plantuml', source, null))
    expect(await svgOf('plantuml', source, light)).not.toBe(await svgOf('plantuml', source, dark))
  })
})
