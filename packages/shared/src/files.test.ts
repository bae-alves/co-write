import { describe, expect, it } from 'vitest'
import { extensionsOf, fileKind, isDiagram, isImage, isTextKind } from './files'

describe('fileKind', () => {
  it.each([
    ['a.md', 'markdown'],
    ['docs/A.MARKDOWN', 'markdown'],
    ['a.mdown', 'markdown'],
    ['a.mkd', 'markdown'],
    ['logo.svg', 'svg'],
    ['flow.mmd', 'mermaid'],
    ['flow.mermaid', 'mermaid'],
    ['a.puml', 'plantuml'],
    ['a.plantuml', 'plantuml'],
    ['a.pu', 'plantuml'],
    ['a.iuml', 'plantuml'],
    ['a.PNG', 'raster'],
    ['a.b.jpeg', 'raster'],
    ['a.jpg', 'raster'],
    ['a.gif', 'raster'],
    ['a.webp', 'raster'],
    ['a.avif', 'raster'],
    ['a.bmp', 'raster'],
    ['favicon.ico', 'raster'],
  ])('%s is %s', (path, kind) => {
    expect(fileKind(path)).toBe(kind)
  })

  it.each([
    'a.txt',
    'a',
    'md',
    '.md',
    'docs/.svg',
    'a.md/b',
    'a.png.exe',
    'a.svgz',
    '',
    'a.',
    'a.constructor',
  ])('%j is nothing the app opens', (path) => {
    expect(fileKind(path)).toBeNull()
  })
})

it('lists the extensions of the kinds that fit, for file dialogs', () => {
  expect(extensionsOf(isDiagram)).toEqual(['mmd', 'mermaid', 'puml', 'plantuml', 'pu', 'iuml'])
  expect(extensionsOf(isTextKind)).toContain('md')
  expect(extensionsOf(isTextKind)).not.toContain('png')
})

describe('what a kind allows', () => {
  it.each([
    ['markdown', { text: true, image: false, diagram: false }],
    ['mermaid', { text: true, image: false, diagram: true }],
    ['plantuml', { text: true, image: false, diagram: true }],
    ['svg', { text: true, image: true, diagram: false }],
    ['raster', { text: false, image: true, diagram: false }],
    [null, { text: false, image: false, diagram: false }],
  ] as const)('%s', (kind, { text, image, diagram }) => {
    expect(isTextKind(kind)).toBe(text)
    expect(isImage(kind)).toBe(image)
    expect(isDiagram(kind)).toBe(diagram)
  })
})
