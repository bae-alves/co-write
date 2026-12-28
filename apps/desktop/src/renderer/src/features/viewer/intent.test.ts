import { beforeEach, describe, expect, it } from 'vitest'
import { createViewerIntents } from './intent'
import { scaleOf, useViewer } from './model'

const intents = createViewerIntents({ model: useViewer })
const state = () => useViewer.getState().state
const scale = () => scaleOf(state())

function open() {
  const close = intents.open()
  intents.measured({ image: { width: 1000, height: 500 } })
  intents.measured({ box: { width: 400, height: 400 } })
  return close
}

beforeEach(() => {
  useViewer.setState(useViewer.getInitialState(), true)
})

describe('viewer intents', () => {
  it('have no scale before both the image and its box are known', () => {
    expect(scale()).toBeNull()
    intents.open()
    expect(scale()).toBeNull()
    intents.measured({ box: { width: 400, height: 400 } })
    expect(scale()).toBeNull()
    intents.measured({ image: { width: 1000, height: 500 } })
    expect(scale()).toBe(0.4)
  })

  it('fit the image into its box, also when either changes', () => {
    open()
    intents.measured({ box: { width: 200, height: 400 } })
    expect(scale()).toBe(0.2)
    intents.measured({ image: { width: 100, height: 100 } })
    expect(scale()).toBe(1)
  })

  it('zoom from what is shown, and keep that when the image or box changes', () => {
    open()
    intents.zoomIn()
    expect(scale()).toBe(0.5)
    intents.zoomOut()
    expect(scale()).toBe(0.33)
    intents.actualSize()
    expect(scale()).toBe(1)
    intents.measured({ image: { width: 10, height: 10 } })
    intents.measured({ box: { width: 1, height: 1 } })
    expect(scale()).toBe(1)
    intents.fit()
    expect(scale()).toBe(0.1)
  })

  it('zoom by the wheel', () => {
    open()
    intents.zoomBy(-100)
    expect(scale()).toBeGreaterThan(0.4)
  })

  it('switch between fitting and the actual size', () => {
    open()
    intents.toggleFit()
    expect(scale()).toBe(1)
    intents.toggleFit()
    expect(scale()).toBe(0.4)
    intents.zoomIn()
    intents.toggleFit()
    expect(scale()).toBe(0.4)
  })

  it('do nothing without an image', () => {
    const before = state()
    intents.zoomIn()
    intents.zoomBy(-100)
    intents.toggleFit()
    intents.measured({ box: { width: 1, height: 1 } })
    expect(state()).toBe(before)
  })

  it('start over for the next image, and are done when the last one closes', () => {
    const closeFirst = open()
    intents.zoomIn()
    const closeSecond = open()
    expect(scale()).toBe(0.4)
    closeFirst() // the old view goes away late
    expect(scale()).toBe(0.4)
    closeSecond()
    expect(state()).toEqual({ tag: 'closed' })
  })
})
