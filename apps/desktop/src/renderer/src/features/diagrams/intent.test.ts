import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { schedule } from '@/kit/schedule'
import type { DiagramKind } from '@co-write/shared'
import type { Drawing } from '@/kit/diagrams'
import { createDiagramIntents } from './intent'
import { diagramKey, useDiagrams } from './model'

/** Draws nothing until `finish` or `fail` settles the drawing under way. */
function setup({ idleResults = 10 } = {}) {
  let current: { resolve(drawing: Drawing): void; reject(error: Error): void } | null = null
  /** What was drawn, oldest first. */
  const drawn: string[] = []
  const intents = createDiagramIntents({
    model: useDiagrams,
    repository: {
      render: (_kind, source) => {
        expect(current, 'one diagram at a time').toBeNull()
        drawn.push(source)
        return new Promise((resolve, reject) => (current = { resolve, reject }))
      },
    },
    idleResults,
    schedule,
  })
  const settle = async (how: (drawing: NonNullable<typeof current>) => void) => {
    const under = current
    if (!under) throw new Error('Nothing is being drawn')
    current = null
    how(under)
    await vi.advanceTimersByTimeAsync(0)
  }
  return {
    drawn,
    show: (source: string, typing = false, kind: DiagramKind = 'mermaid') =>
      intents.request(kind, source, typing),
    finish: () =>
      settle(({ resolve }) => resolve({ url: `data:${drawn.at(-1)}`, width: 10, height: 20 })),
    fail: (reason: string) => settle(({ reject }) => reject(new Error(reason))),
    /** Lets `ms` pass. */
    wait: (ms = 0) => vi.advanceTimersByTimeAsync(ms),
  }
}

const result = (source: string, kind: DiagramKind = 'mermaid') =>
  useDiagrams.getState().state.results.get(diagramKey(kind, source))
const ready = (source: string) => ({
  status: 'ready',
  drawing: { url: `data:${source}`, width: 10, height: 20 },
})

beforeEach(() => {
  vi.useFakeTimers()
  useDiagrams.setState(useDiagrams.getInitialState(), true)
})
afterEach(() => void vi.useRealTimers())

describe('drawing', () => {
  it('draws a diagram that is shown', async () => {
    const { show, wait, finish } = setup()
    show('a')
    await wait()
    expect(result('a')).toBeUndefined()
    await finish()
    expect(result('a')).toEqual(ready('a'))
  })

  it('tells what is wrong with a diagram and goes on with the next one', async () => {
    const { show, wait, fail, finish } = setup()
    show('bad')
    show('good')
    await wait()
    await fail('Line 1: oops')
    expect(result('bad')).toEqual({ status: 'failed', reason: 'Line 1: oops' })
    await finish()
    expect(result('good')).toEqual(ready('good'))
  })

  it('draws the same text only once, but once per kind', async () => {
    const { show, wait, finish, drawn } = setup()
    show('a')
    show('a')
    await wait()
    show('a')
    await finish()
    show('a')
    await wait()
    expect(drawn).toEqual(['a'])
    show('a', false, 'plantuml')
    await wait()
    expect(drawn).toEqual(['a', 'a'])
    expect(result('a', 'plantuml')).toBeUndefined()
  })
})

describe('the order', () => {
  it('is that of the page for diagrams that appear together', async () => {
    const { show, wait, finish, drawn } = setup()
    for (const source of ['a', 'b', 'c']) show(source)
    await wait()
    await finish()
    await finish()
    await finish()
    expect(drawn).toEqual(['a', 'b', 'c'])
  })

  it('puts what appears later before what still waits', async () => {
    const { show, wait, finish, drawn } = setup()
    for (const source of ['a', 'b', 'c']) show(source)
    await wait()
    show('x')
    show('y')
    // Asked for again, so it is among the newest too.
    show('c')
    for (let left = 5; left > 0; left--) await finish()
    expect(drawn).toEqual(['a', 'c', 'x', 'y', 'b'])
  })

  it('leaves the page a moment between two diagrams', async () => {
    const { show, wait, drawn, finish } = setup()
    show('a')
    show('b')
    expect(drawn).toEqual([])
    await wait()
    const drew = vi.fn(() => drawn.length)
    setTimeout(drew)
    await finish()
    expect(drew).toHaveReturnedWith(1)
    expect(drawn).toEqual(['a', 'b'])
  })
})

describe('while typing', () => {
  it('waits for a pause and skips what was replaced', async () => {
    const { show, wait, drawn } = setup()
    let hide = show('a')
    for (const source of ['ab', 'abc', 'abcd']) {
      hide()
      hide = show(source, true)
      await wait(200)
    }
    expect(drawn).toEqual([])
    await wait(100)
    expect(drawn).toEqual(['abcd'])
  })

  it('does not wait for a diagram it knows', async () => {
    const { show, wait, finish, drawn } = setup()
    show('a')()
    const hide = show('a')
    await wait()
    await finish()
    hide()
    show('a', true)
    expect(result('a')).toEqual(ready('a'))
    await wait(1000)
    expect(drawn).toEqual(['a'])
  })

  it('does not wait if another view wants the same diagram now', async () => {
    const { show, wait, finish, drawn } = setup()
    show('a', true)
    show('a')
    await wait()
    expect(drawn).toEqual(['a'])
    await wait(1000)
    await finish()
    await wait(1000)
    expect(drawn).toEqual(['a'])
  })
})

describe('diagrams that are no longer shown', () => {
  it('are not drawn', async () => {
    const { show, wait, drawn } = setup()
    show('a')()
    show('b', true)()
    await wait(1000)
    expect(drawn).toEqual([])
  })

  it('are drawn as long as one view is left', async () => {
    const { show, wait, drawn } = setup()
    const hide = show('a')
    show('a')
    hide()
    hide()
    await wait()
    expect(drawn).toEqual(['a'])
  })

  it('are kept in case they come back, even if drawing had just begun', async () => {
    const { show, wait, finish } = setup()
    const hide = show('a')
    await wait()
    hide()
    await finish()
    expect(result('a')).toEqual(ready('a'))
  })

  it('are forgotten when there are too many, the oldest first', async () => {
    const { show, wait, finish } = setup({ idleResults: 2 })
    const draw = async (source: string) => {
      const hide = show(source)
      await wait()
      await finish()
      return hide
    }
    await draw('shown')
    const hides = [await draw('a'), await draw('b')]
    hides.forEach((hide) => hide())
    // Shown again and hidden later than b.
    show('a')()
    ;(await draw('c'))()
    expect(result('b')).toBeUndefined()
    for (const source of ['shown', 'a', 'c']) expect(result(source)).toEqual(ready(source))
  })

  it('count from when they are drawn, if they were hidden before', async () => {
    const { show, wait, finish } = setup({ idleResults: 1 })
    for (const source of ['a', 'b']) {
      const hide = show(source)
      await wait()
      hide()
      await finish()
    }
    expect(result('a')).toBeUndefined()
    // This one never was, so it takes nobody's place.
    show('c')()
    expect(result('b')).toEqual(ready('b'))
  })

  it('are not forgotten while they are shown, however many', async () => {
    const { show, wait, finish } = setup({ idleResults: 1 })
    for (const source of ['a', 'b', 'c']) show(source)
    await wait()
    for (let left = 3; left > 0; left--) await finish()
    for (const source of ['a', 'b', 'c']) expect(result(source)).toEqual(ready(source))
  })
})
