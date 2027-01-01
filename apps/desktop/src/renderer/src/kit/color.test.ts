import { describe, expect, it } from 'vitest'
import { contrast, distance, fade, flatten, luminance, mix, rewrite } from './color'

describe('rewrite', () => {
  it.each([
    ['#ABC', '#aabbcc'],
    ['#ABCD', '#aabbccdd'],
    ['#A1B2C3', '#a1b2c3'],
    ['#A1B2C3D4', '#a1b2c3d4'],
    ['#a1b2c3FF', '#a1b2c3'],
    ['#fffF', '#ffffff'],
    ['#0000', '#00000000'],
  ])('writes %s as %s', (color, expected) => {
    expect(rewrite(color)).toBe(expected)
  })

  it.each(['red', '#ggg', '#ff', '#fff;}', '#fff\n', 'url(x)', ''])('refuses %j', (color) => {
    expect(() => rewrite(color)).toThrow()
  })
})

it('puts a see-through color on another', () => {
  expect(flatten('#ffffff80', '#000000')).toBe('#808080')
  expect(flatten('#ff000000', '#123456')).toBe('#123456')
  expect(flatten('#ABCDEF', '#000000')).toBe('#abcdef')
})

it('fades and mixes', () => {
  expect(fade('#123456', 0.2)).toBe('#12345633')
  expect(mix('#ffffff', '#000000', 0.5)).toBe('#808080')
  expect(mix('#ffffff', '#000000', 0)).toBe('#000000')
  expect(mix('#ffffff', '#000000', 1)).toBe('#ffffff')
})

describe('comparing', () => {
  it('measures contrast as WCAG does', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21)
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21)
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 1)
    expect(luminance('#ffffff')).toBeCloseTo(1)
  })

  it('tells colors of the same brightness apart', () => {
    expect(distance('#123456', '#123456')).toBe(0)
    expect(distance('#fce1e8', '#f3e7ea')).toBeGreaterThan(8)
    expect(distance('#252526', '#272727')).toBeLessThan(8)
  })
})
