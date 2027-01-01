import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { schedule } from '@/kit/schedule'
import type { DiagramKind } from '@co-write/shared'
import type { Drawing } from '@/kit/diagrams'
import { PRESETS, type Theme } from '@/kit/themes'
import { createDiagramIntents } from './intent'
import { diagramKey, useDiagrams } from './model'

const [dark, light] = PRESETS as [Theme, Theme]
/** Exports have no theme for it. */
const paper = null

/** Draws nothing until `finish` or `fail` settles the drawing under way. */
function setup({ idleResults = 10 } = {}) {
  let current: { resolve(drawing: Drawing): void; reject(error: Error): void } | null = null
  /** What was drawn, oldest first. */
  const drawn: string[] = []
  const themes: (string | null)[] = []
  const intents = createDiagramIntents({
    model: useDiagrams,
    repository: {
      render: (_kind, source, theme) => {
        themes.push(theme && theme.id)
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
    themes,
    draw: (source: string, theme: Theme | null) => intents.draw('mermaid', source, theme),
    show: (source: string, typing = false, kind: DiagramKind = 'mermaid', theme = dark) =>
      intents.request(kind, source, theme, typing),
    finish: () =>
      settle(({ resolve }) => resolve({ url: `data:${drawn.at(-1)}`, width: 10, height: 20 })),
    fail: (reason: string) => settle(({ reject }) => reject(new Error(reason))),
    /** Lets `ms` pass. */
    wait: (ms = 0) => vi.advanceTimersByTimeAsync(ms),
  }
}

const result = (source: string, kind: DiagramKind = 'mermaid', theme = dark) =>
  useDiagrams.getState().state.results.get(diagramKey(kind, source, theme.id))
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

describe('another theme', () => {
  const inTheme = (show: ReturnType<typeof setup>['show'], source: string, theme: Theme) =>
    show(source, false, 'mermaid', theme)

  it('has what is on screen drawn again, and what it was before if it comes back', async () => {
    const { show, wait, finish, themes } = setup()
    const release = show('a')
    await wait()
    await finish()
    release()
    const releaseLight = inTheme(show, 'a', light)
    await wait()
    await finish()
    expect(themes).toEqual([dark.id, light.id])
    expect(result('a', 'mermaid', light)).toEqual(ready('a'))
    releaseLight()
    show('a')
    await wait()
    expect(themes).toHaveLength(2)
  })

  it('does not get what was being drawn for the one before', async () => {
    const { show, wait, finish, themes } = setup()
    const release = show('a')
    await wait()
    release()
    inTheme(show, 'a', light)
    await wait()
    await finish()
    expect(result('a')).toEqual(ready('a'))
    expect(result('a', 'mermaid', light)).toBeUndefined()
    await finish()
    expect(result('a', 'mermaid', light)).toEqual(ready('a'))
    expect(themes).toEqual([dark.id, light.id])
  })

  it('leaves out what was only waiting to be drawn for the one before', async () => {
    const { show, wait, finish, drawn, themes } = setup()
    show('a')
    await wait()
    const release = show('b')
    release()
    inTheme(show, 'b', light)
    await finish()
    await finish()
    expect(drawn).toEqual(['a', 'b'])
    expect(themes).toEqual([dark.id, light.id])
  })
})

describe('for an export', () => {
  it('draws in the colors asked for, after what the reader waits for', async () => {
    const { show, draw, wait, finish, drawn, themes } = setup()
    const printed = draw('a', paper)
    show('a')
    show('b')
    await wait()
    await finish()
    await finish()
    await finish()
    expect(drawn).toEqual(['a', 'b', 'a'])
    expect(themes).toEqual([dark.id, dark.id, null])
    expect(await printed).toEqual(ready('a').drawing)
    expect(result('a')).toEqual(ready('a'))
  })

  it('never draws at the same time as the page: the engines know one set of colors', async () => {
    const { show, draw, wait, finish, drawn, themes } = setup()
    void draw('paper', paper)
    await wait()
    show('screen') // while the one for paper is being drawn
    void draw('more paper', paper)
    await wait()
    expect(drawn).toEqual(['paper'])
    await finish()
    expect(drawn).toEqual(['paper', 'screen'])
    await finish()
    expect(drawn).toEqual(['paper', 'screen', 'more paper'])
    await finish()
    expect(themes).toEqual([null, dark.id, null])
    expect([...useDiagrams.getState().state.results.keys()]).toEqual([
      diagramKey('mermaid', 'screen', dark.id),
    ])
  })

  it('takes what is on screen if that will do', async () => {
    const { show, draw, wait, finish, drawn } = setup()
    show('a')
    await wait()
    await finish()
    expect(await draw('a', dark)).toEqual(ready('a').drawing)
    expect(drawn).toEqual(['a'])
    void draw('a', paper)
    await wait()
    expect(drawn).toEqual(['a', 'a'])
    await finish()
    void draw('a', light)
    await wait()
    expect(drawn).toEqual(['a', 'a', 'a'])
  })

  it('does not hold on to what it drew, nor mix up the colors', async () => {
    const { show, draw, wait, finish, themes } = setup()
    const printed = draw('a', paper)
    await wait()
    await finish()
    await printed
    expect(useDiagrams.getState().state.results.size).toBe(0)
    show('a')
    await wait()
    await finish()
    expect(themes).toEqual([null, dark.id])
  })

  it('gives up on a diagram with an error, and goes on', async () => {
    const { draw, wait, fail, finish } = setup()
    const [bad, good] = [draw('bad', dark), draw('good', dark)]
    await wait()
    await fail('oops')
    await finish()
    expect(await Promise.all([bad, good])).toEqual([null, ready('good').drawing])
  })

  it('knows a diagram on screen that can’t be drawn', async () => {
    const { show, draw, wait, fail, drawn } = setup()
    show('bad')
    await wait()
    await fail('oops')
    expect(await draw('bad', dark)).toBeNull()
    expect(drawn).toEqual(['bad'])
  })
})
