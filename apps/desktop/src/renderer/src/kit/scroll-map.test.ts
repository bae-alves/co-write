import { describe, expect, it } from 'vitest'
import { lineAt, topOf, type Anchor } from './scroll-map'

const anchors: Anchor[] = [
  { line: 1, top: 0 },
  { line: 3, top: 100 },
  { line: 13, top: 200 }, // ten lines of source in a short block
  { line: 14, top: 800 }, // one line of source, a tall image
]

describe('scroll map', () => {
  it.each([
    [1, 0],
    [2, 50],
    [3, 100],
    [8, 150],
    [13, 200],
    [13.5, 500],
    [14, 800],
  ])('puts line %d at %d and back', (line, top) => {
    expect(topOf(anchors, line)).toBe(top)
    expect(lineAt(anchors, top)).toBe(line)
  })

  it('stays inside the document', () => {
    expect(topOf(anchors, 0)).toBe(0)
    expect(topOf(anchors, 99)).toBe(800)
    expect(lineAt(anchors, -20)).toBe(1)
    expect(lineAt(anchors, 5000)).toBe(14)
  })

  it('takes the first of several blocks in the same place', () => {
    const flat = [
      { line: 1, top: 0 },
      { line: 5, top: 0 },
      { line: 9, top: 90 },
    ]
    expect(lineAt(flat, 0)).toBe(1)
    expect(topOf(flat, 5)).toBe(0)
    expect(lineAt(flat, 45)).toBe(7)
  })

  it('has only the top without blocks', () => {
    expect(topOf([], 7)).toBe(0)
    expect(lineAt([], 70)).toBe(1)
  })
})
