import { describe, expect, it } from 'vitest'
import { fileKind, isImage, isTextKind } from './files'

describe('fileKind', () => {
  it.each([
    ['a.md', 'markdown'],
    ['docs/A.MARKDOWN', 'markdown'],
    ['a.mdown', 'markdown'],
    ['a.mkd', 'markdown'],
    ['logo.svg', 'svg'],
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

describe('what a kind allows', () => {
  it('edits Markdown and SVG as text, and shows SVG and raster files as images', () => {
    expect(['markdown', 'svg', 'raster', null].map((kind) => isTextKind(kind as never))).toEqual([
      true,
      true,
      false,
      false,
    ])
    expect(['markdown', 'svg', 'raster', null].map((kind) => isImage(kind as never))).toEqual([
      false,
      true,
      true,
      false,
    ])
  })
})
