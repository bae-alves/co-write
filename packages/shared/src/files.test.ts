import { describe, expect, it } from 'vitest'
import {
  columnsOf,
  extensionOf,
  extensionsOf,
  fileKind,
  isDiagram,
  isImage,
  isSameSort,
  isTextKind,
  namedAfter,
  type FileKind,
} from './files'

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
    ['a.txt', 'text'],
    ['letter.RTF', 'rtf'],
    ['paper.PDF', 'pdf'],
    ['data.JSON', 'text'],
    ['a.json5', 'text'],
    ['conf/app.yaml', 'text'],
    ['src/main.kt', 'text'],
    ['a.ps1', 'text'],
    ['.env', 'text'],
    ['x/.editorconfig', 'text'],
    ['prod.env', 'text'],
    ['Makefile', 'text'],
    ['docker/Dockerfile', 'text'],
    ['LICENSE', 'text'],
    ['readme', 'text'],
  ])('%s is %s', (path, kind) => {
    expect(fileKind(path)).toBe(kind)
  })

  it.each([
    'a',
    'a.exe',
    'a.zip',
    'Makefile/a',
    '.gitignore',
    '.txt',
    'constructor',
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

it.each([
  ['docs/a.md', '.md'],
  ['a.tar.gz', '.gz'],
  ['v1.2/Makefile', ''],
  ['x/.env', ''],
  ['a.', ''],
])('the extension of %s is %j', (path, extension) => {
  expect(extensionOf(path)).toBe(extension)
})

it.each([
  ['a.md', 'b.json', true],
  ['a.md', 'Makefile', true],
  ['a.png', 'b.jpg', true],
  ['a.pdf', 'b.pdf', true],
  ['a.md', 'a.png', false],
  ['a.png', 'a.pdf', false],
  ['a.pdf', 'a.md', false],
  ['a.exe', 'b.exe', false],
])('%s and %s hold the same sort of data: %s', (a, b, same) => {
  expect(isSameSort(a, b)).toBe(same)
  expect(isSameSort(b, a)).toBe(same)
})

describe('namedAfter', () => {
  it.each([
    ['a.md', 'b', 'b.md'],
    ['a.md', 'b.json', 'b.json'],
    ['a.md', 'docs/README', 'docs/README.md'],
    ['a.md', 'Makefile', 'Makefile'],
    ['a.md', 'b.png', 'b.png.md'],
    ['a.json', 'README', 'README'],
    ['x.y/Makefile', 'b', 'b.txt'],
    ['a.PNG', 'b', 'b.PNG'],
    ['a.png', 'b.md', 'b.md.png'],
    ['a.png', 'LICENSE', 'LICENSE.png'],
    ['a.pdf', 'b', 'b.pdf'],
    ['a.pdf', 'b.png', 'b.png.pdf'],
    ['a.png', 'b.pdf', 'b.pdf.png'],
  ])('%s → %s: %s', (original, path, name) => {
    expect(namedAfter(original, path)).toBe(name)
  })
})

describe('columnsOf', () => {
  it.each<[FileKind | null, boolean, boolean]>([
    ['markdown', true, true],
    ['mermaid', true, true],
    ['svg', true, true],
    ['rtf', true, true],
    ['raster', true, true], // facts about the image stand in for its source
    ['text', true, false],
    ['pdf', false, true],
    [null, true, true],
  ])('%s', (kind, source, preview) => {
    expect(columnsOf(kind)).toEqual({ source, preview })
    expect(columnsOf(kind)).toBe(columnsOf(kind))
  })
})

describe('what a kind allows', () => {
  it.each([
    ['markdown', { text: true, image: false, diagram: false }],
    ['mermaid', { text: true, image: false, diagram: true }],
    ['plantuml', { text: true, image: false, diagram: true }],
    ['svg', { text: true, image: true, diagram: false }],
    ['raster', { text: false, image: true, diagram: false }],
    ['text', { text: true, image: false, diagram: false }],
    ['rtf', { text: true, image: false, diagram: false }],
    ['pdf', { text: false, image: false, diagram: false }],
    [null, { text: false, image: false, diagram: false }],
  ] as const)('%s', (kind, { text, image, diagram }) => {
    expect(isTextKind(kind)).toBe(text)
    expect(isImage(kind)).toBe(image)
    expect(isDiagram(kind)).toBe(diagram)
  })
})
