import { describe, expect, it } from 'vitest'
import { fitScale, MAX_SCALE, shiftToKeep, stepScale, wheelScale } from './zoom'

const size = (width: number, height: number) => ({ width, height })

describe('fitScale', () => {
  it.each([
    ['wide', size(1000, 100), size(500, 500), 0.5],
    ['tall', size(100, 1000), size(500, 250), 0.25],
    ['exactly as large', size(500, 500), size(500, 500), 1],
    ['small, which is not enlarged', size(10, 10), size(500, 500), 1],
    ['in a box that is folded away', size(10, 10), size(0, 0), 1],
  ])('%s', (_name, image, box, scale) => {
    expect(fitScale(image, box)).toBe(scale)
  })
})

describe('stepScale', () => {
  it.each([
    [1, 1, 1.25],
    [1, -1, 0.75],
    [0.43, 1, 0.5],
    [0.43, -1, 0.33],
    [MAX_SCALE, 1, MAX_SCALE],
    [0.05, -1, 0.05],
    [0.01, -1, 0.01], // a huge image that fits at 1%
    [0.01, 1, 0.05],
  ] as const)('from %d in direction %d to %d', (from, direction, to) => {
    expect(stepScale(from, direction)).toBe(to)
  })
})

describe('wheelScale', () => {
  it('enlarges scrolling up, and undoes it scrolling down', () => {
    const larger = wheelScale(1, -100)
    expect(larger).toBeGreaterThan(1.1)
    expect(larger).toBeLessThan(1.5)
    expect(wheelScale(larger, 100)).toBeCloseTo(1)
  })

  it('is finer for the small steps of a touchpad, and never leaps', () => {
    expect(wheelScale(1, -2)).toBeLessThan(1.05)
    expect(wheelScale(1, -5000)).toBe(wheelScale(1, -100))
  })

  it('stays within bounds', () => {
    expect(wheelScale(MAX_SCALE, -100)).toBe(MAX_SCALE)
    expect(wheelScale(0.05, 100)).toBe(0.05)
    expect(wheelScale(0.01, 100)).toBe(0.01)
  })
})

describe('shiftToKeep', () => {
  it('says how far to scroll so that a point stays where it is', () => {
    // Twice as large from the same corner: what was at 30 is at 50 now.
    expect(shiftToKeep(30, { start: 10, length: 100 }, { start: 10, length: 200 })).toBe(20)
    // Centred, so it grew to both sides.
    expect(shiftToKeep(60, { start: 10, length: 100 }, { start: -40, length: 200 })).toBe(0)
  })

  it('keeps the nearest edge for a point beside the image', () => {
    expect(shiftToKeep(0, { start: 10, length: 100 }, { start: 20, length: 200 })).toBe(10)
    expect(shiftToKeep(500, { start: 10, length: 100 }, { start: 10, length: 200 })).toBe(100)
  })

  it('has nothing to keep when there was nothing', () => {
    expect(shiftToKeep(30, { start: 0, length: 0 }, { start: 0, length: 200 })).toBe(0)
  })
})
