import { beforeEach, describe, expect, it, vi } from 'vitest'
import { blockLines, renderMarkdown } from '@/kit/markdown'
import { createPreviewIntents } from './intent'
import { usePreview } from './model'

function setup({ loadGrammars = async () => false } = {}) {
  const pending: (() => void)[] = []
  const render = vi.fn(renderMarkdown)
  const intents = createPreviewIntents({
    model: usePreview,
    render,
    loadGrammars,
    schedule: (task) => {
      pending.push(task)
      return () => pending.splice(pending.indexOf(task), 1)
    },
  })
  const flush = () => pending.splice(0).forEach((task) => task())
  return { intents, flush, pending, render, state: () => usePreview.getState().state }
}

beforeEach(() => {
  usePreview.setState(usePreview.getInitialState(), true)
})

describe('preview intents', () => {
  it('renders the first text immediately', () => {
    const { intents, state } = setup()
    intents.textChanged('# hello')
    const current = state()
    expect(current.tag).toBe('rendered')
    if (current.tag === 'rendered') expect(blockLines(current.tree)).toEqual([1])
  })

  it('coalesces bursts of edits into one render of the latest text', () => {
    const { intents, flush, pending, state } = setup()
    intents.textChanged('a')
    intents.textChanged('a\n\nb')
    intents.textChanged('a\n\nb\n\nc')
    expect(pending).toHaveLength(1)
    flush()
    const current = state()
    if (current.tag !== 'rendered') throw new Error('expected rendered')
    expect(blockLines(current.tree)).toEqual([1, 3, 5])
  })

  it('follows the editor scroll position and keeps it across renders', () => {
    const { intents, flush, state } = setup()
    intents.textChanged('a')
    intents.followSource(12)
    intents.textChanged('b')
    flush()
    expect(state()).toMatchObject({ tag: 'rendered', anchorLine: 12 })
  })

  it('jumps to an anchor, again each time it is asked to', () => {
    const { intents, flush, state } = setup()
    intents.textChanged('# a')
    intents.revealAnchor('a')
    const first = state()
    expect(first).toMatchObject({ tag: 'rendered', target: { id: 'user-content-a' } })
    intents.revealAnchor('a')
    const second = state()
    if (first.tag !== 'rendered' || second.tag !== 'rendered') throw new Error('expected rendered')
    expect(second.target).not.toBe(first.target)
    intents.textChanged('# a\n\nb')
    flush()
    expect(state()).toMatchObject({ target: second.target }) // typing does not jump again
  })

  it('has no anchors while nothing is rendered', () => {
    const { intents, state } = setup()
    intents.revealAnchor('a')
    expect(state()).toEqual({ tag: 'empty' })
  })

  describe('when grammars arrive', () => {
    /** Each render asks for grammars; `arrive` answers the oldest question. */
    function setupLoading() {
      const asked: ((loaded: boolean) => void)[] = []
      const base = setup({ loadGrammars: () => new Promise((resolve) => asked.push(resolve)) })
      const arrive = async (loaded: boolean) => {
        asked.shift()?.(loaded)
        await Promise.resolve()
      }
      return { ...base, asked, arrive }
    }

    it('renders again, where the reader was', async () => {
      const { intents, arrive, render, state } = setupLoading()
      intents.textChanged('a')
      intents.followSource(12)
      await arrive(true)
      expect(render).toHaveBeenCalledTimes(2)
      expect(state()).toMatchObject({ tag: 'rendered', anchorLine: 12 })
    })

    it('leaves the page alone when none did', async () => {
      const { intents, arrive, asked, render } = setupLoading()
      intents.textChanged('a')
      await arrive(false)
      expect(render).toHaveBeenCalledOnce()
      expect(asked).toHaveLength(0)
    })

    it('leaves it to a render that is already waiting', async () => {
      const { intents, arrive, flush, render } = setupLoading()
      intents.textChanged('a')
      intents.textChanged('ab')
      await arrive(true)
      expect(render).toHaveBeenCalledOnce()
      flush()
      expect(render).toHaveBeenCalledTimes(2)
      expect(render).toHaveBeenLastCalledWith('ab')
    })

    it('does nothing once the document is closed', async () => {
      const { intents, arrive, render, state } = setupLoading()
      intents.textChanged('a')
      intents.clear()
      await arrive(true)
      expect(render).toHaveBeenCalledOnce()
      expect(state()).toEqual({ tag: 'empty' })
    })

    it('renders the document that is open by then', async () => {
      const { intents, arrive, render } = setupLoading()
      intents.textChanged('old')
      intents.clear()
      intents.textChanged('new')
      await arrive(true)
      expect(render).toHaveBeenLastCalledWith('new')
    })
  })

  it('clears and drops a pending render', () => {
    const { intents, pending, state } = setup()
    intents.textChanged('a')
    intents.textChanged('b')
    intents.clear()
    expect(pending).toHaveLength(0)
    expect(state()).toEqual({ tag: 'empty' })
  })
})
