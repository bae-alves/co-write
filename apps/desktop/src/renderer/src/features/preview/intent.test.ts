import { beforeEach, describe, expect, it, vi } from 'vitest'
import { textOf } from '@/kit/hast'
import { blockLines, renderMarkdown } from '@/kit/markdown'
import { renderRtf } from '@/kit/rtf'
import { createPreviewIntents } from './intent'
import { usePreview } from './model'

function setup({ loadGrammars = async () => false } = {}) {
  const pending: (() => void)[] = []
  const render = vi.fn(renderMarkdown)
  const scrollSource = vi.fn()
  const placeCursor = vi.fn<(line: number) => void>()
  const toggleInSource = vi.fn<(line: number, text: string) => boolean>(() => true)
  const intents = createPreviewIntents({
    model: usePreview,
    render: { markdown: render, rtf: renderRtf },
    loadGrammars,
    scrollSource,
    placeCursor,
    toggleInSource,
    draw: (source) =>
      source.startsWith('<svg') ? { url: `data:${source}` } : { error: 'Not an SVG' },
    schedule: (task) => {
      pending.push(task)
      return () => pending.splice(pending.indexOf(task), 1)
    },
  })
  const flush = () => pending.splice(0).forEach((task) => task())
  return {
    intents,
    flush,
    pending,
    render,
    scrollSource,
    placeCursor,
    toggleInSource,
    state: () => usePreview.getState().state,
  }
}

beforeEach(() => {
  usePreview.setState(usePreview.getInitialState(), true)
})

describe('page', () => {
  it('has what was typed last, with all of its code in color', async () => {
    const loadGrammars = vi.fn(async () => true)
    const { intents, render } = setup({ loadGrammars })
    expect(await intents.page()).toBeNull()
    intents.opened('markdown', 'one')
    await Promise.resolve()
    intents.textChanged('two')
    render.mockClear()
    loadGrammars.mockClear()
    const page = intents.page()
    intents.textChanged('three')
    expect(blockLines((await page)!)).toEqual([1])
    expect(loadGrammars).toHaveBeenCalledOnce()
    // Again after its grammars came, and still the text it was asked for.
    expect(render.mock.calls).toEqual([['two'], ['two']])
  })

  it('is only there for Markdown', async () => {
    const { intents } = setup()
    intents.opened('svg', '<svg/>')
    expect(await intents.page()).toBeNull()
    intents.fileOpened('a.png')
    expect(await intents.page()).toBeNull()
  })
})

describe('a document that is shown again', () => {
  it('starts out at the line that was at the top', async () => {
    const { intents, state, flush, scrollSource } = setup()
    expect(intents.line()).toBe(1)
    intents.opened('markdown', '# one\n\ntwo\n\nthree', 5)
    expect(state()).toMatchObject({ tag: 'rendered', anchorLine: 5, leader: 'source' })
    expect(intents.line()).toBe(5)
    intents.textChanged('# one\n\ntwo\n\nthree!')
    flush()
    expect(intents.line()).toBe(5)
    expect(scrollSource).not.toHaveBeenCalled()
    intents.followSource(3)
    expect(intents.line()).toBe(3)
    intents.opened('markdown', '# another')
    expect(intents.line()).toBe(1)
    intents.fileOpened('a.png')
    expect(intents.line()).toBe(1)
  })

  it('does so when it can only be drawn later', async () => {
    const { intents, flush } = setup()
    intents.opened('svg', 'not yet', 4)
    intents.textChanged('<svg/>')
    flush()
    expect(intents.line()).toBe(1) // a drawing has no lines
    intents.clear()
    intents.opened('markdown', 'one')
    expect(intents.line()).toBe(1)
  })
})

describe('an RTF file', () => {
  it('is rendered like a page, by its own rules', async () => {
    const { intents, state, flush, render } = setup()
    intents.opened('rtf', '{\\rtf1 # one\\par}')
    expect(state()).toMatchObject({ tag: 'rendered', anchorLine: 1, leader: 'source' })
    const text = () => {
      const now = state()
      return now.tag === 'rendered' ? textOf(now.tree) : null
    }
    expect(text()).toBe('# one')
    intents.textChanged('{\\rtf1 two\\par}')
    flush()
    expect(text()).toBe('two')
    expect(textOf((await intents.page())!)).toBe('two')
    expect(render).not.toHaveBeenCalled()
    intents.opened('markdown', '# three')
    expect(text()).toBe('three')
  })
})

describe('a text file', () => {
  it('has no preview, whatever is typed', () => {
    const { intents, state, flush, pending } = setup()
    intents.opened('markdown', '# a')
    intents.opened('text', '{}')
    expect(state()).toEqual({ tag: 'empty' })
    intents.textChanged('{"a": 1}')
    expect(pending).toHaveLength(0)
    flush()
    expect(state()).toEqual({ tag: 'empty' })
    intents.opened('markdown', '# b')
    expect(state().tag).toBe('rendered')
  })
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

  describe('an SVG file', () => {
    it('shows the drawing, and its latest version after a pause', () => {
      const { intents, flush, pending, render, state } = setup()
      intents.opened('svg', '<svg/>')
      expect(state()).toEqual({ tag: 'drawing', url: 'data:<svg/>', error: null })
      intents.textChanged('<svg>1')
      intents.textChanged('<svg>2')
      expect(pending).toHaveLength(1)
      flush()
      expect(state()).toEqual({ tag: 'drawing', url: 'data:<svg>2', error: null })
      expect(render).not.toHaveBeenCalled()
    })

    it('keeps the last good drawing next to the error, until it is right again', () => {
      const { intents, flush, state } = setup()
      intents.opened('svg', '<svg>1')
      intents.textChanged('oops')
      flush()
      expect(state()).toEqual({ tag: 'drawing', url: 'data:<svg>1', error: 'Not an SVG' })
      intents.textChanged('<svg>2')
      flush()
      expect(state()).toEqual({ tag: 'drawing', url: 'data:<svg>2', error: null })
    })

    it('has nothing to show or to complain about while empty', () => {
      const { intents, flush, state } = setup()
      intents.opened('svg', ' \n')
      expect(state()).toEqual({ tag: 'drawing', url: null, error: null })
      intents.textChanged('<svg>1')
      flush()
      intents.textChanged('')
      flush()
      expect(state()).toEqual({ tag: 'drawing', url: null, error: null })
    })

    it('leaves nothing behind for the next file, not even a render under way', () => {
      const { intents, pending, state } = setup()
      intents.opened('svg', '<svg>1')
      intents.textChanged('<svg>2')
      intents.opened('svg', 'oops')
      expect(pending).toEqual([])
      expect(state()).toEqual({ tag: 'drawing', url: null, error: 'Not an SVG' })
      intents.opened('markdown', '# hello')
      expect(state()).toMatchObject({ tag: 'rendered', anchorLine: 1 })
    })

    it('has no lines to scroll to, tasks or headings', () => {
      const { intents, scrollSource, toggleInSource, state } = setup()
      intents.opened('svg', '<svg/>')
      const before = state()
      intents.lead('preview')
      intents.followPreview(3)
      intents.followSource(3)
      intents.toggleTask(1)
      intents.revealAnchor('x')
      intents.sourceShows(true)
      expect(state()).toBe(before)
      expect(scrollSource).not.toHaveBeenCalled()
      expect(toggleInSource).not.toHaveBeenCalled()
    })
  })

  describe('a diagram file', () => {
    it('is handed to the view as it is, and again after a pause in typing', () => {
      const { intents, flush, pending, render, state } = setup()
      intents.opened('mermaid', 'flowchart')
      expect(state()).toEqual({ tag: 'diagram', kind: 'mermaid', source: 'flowchart' })
      intents.textChanged('flowchart L')
      intents.textChanged('flowchart LR')
      expect(pending).toHaveLength(1)
      flush()
      expect(state()).toEqual({ tag: 'diagram', kind: 'mermaid', source: 'flowchart LR' })
      expect(render).not.toHaveBeenCalled()
    })

    it('leaves nothing behind for the next file', () => {
      const { intents, pending, state } = setup()
      intents.opened('mermaid', 'a')
      intents.textChanged('b')
      intents.opened('plantuml', 'c')
      expect(pending).toEqual([])
      expect(state()).toEqual({ tag: 'diagram', kind: 'plantuml', source: 'c' })
      intents.clear()
      expect(state()).toEqual({ tag: 'empty' })
    })
  })

  it('shows an image file, which has no text', () => {
    const { intents, pending, state } = setup()
    intents.opened('svg', '<svg>1')
    intents.textChanged('<svg>2')
    intents.fileOpened('img/a.png')
    expect(pending).toEqual([])
    expect(state()).toEqual({ tag: 'viewed', path: 'img/a.png' })
    intents.opened('markdown', 'x')
    expect(state().tag).toBe('rendered')
  })

  describe('scrolling together', () => {
    it('ignores the preview while the source leads', () => {
      const { intents, scrollSource, state } = setup()
      intents.textChanged('a')
      intents.followSource(12)
      intents.followPreview(11.8) // the preview scrolling to line 12 reports back
      expect(scrollSource).not.toHaveBeenCalled()
      expect(state()).toMatchObject({ anchorLine: 12, leader: 'source' })
    })

    it('ignores the source once the preview leads', () => {
      const { intents, scrollSource, state } = setup()
      intents.textChanged('a')
      intents.lead('preview')
      intents.followPreview(30)
      expect(scrollSource).toHaveBeenCalledExactlyOnceWith(30)
      intents.followSource(29.7)
      expect(state()).toMatchObject({ anchorLine: 30, leader: 'preview' })
    })

    it('hands the lead back when the source is used again', () => {
      const { intents, scrollSource, state } = setup()
      intents.textChanged('a')
      intents.lead('preview')
      intents.followPreview(30)
      intents.lead('source')
      intents.followSource(5)
      intents.followPreview(5.1)
      expect(scrollSource).toHaveBeenCalledOnce()
      expect(state()).toMatchObject({ anchorLine: 5, leader: 'source' })
    })

    it('settles when both sides answer every scroll, wherever they really end up', () => {
      const { intents, scrollSource, state } = setup()
      intents.textChanged('a')
      scrollSource.mockImplementation((line: number) => intents.followSource(line - 3))
      const stop = usePreview.subscribe(() => intents.followPreview(99))
      intents.followSource(12)
      expect(state()).toMatchObject({ anchorLine: 12 })
      stop()
      intents.lead('preview')
      intents.followPreview(40)
      expect(scrollSource).toHaveBeenCalledExactlyOnceWith(40)
      expect(state()).toMatchObject({ anchorLine: 40 })
    })

    it('keeps the leader and the place when the text changes', () => {
      const { intents, flush, state } = setup()
      intents.textChanged('a')
      intents.lead('preview')
      intents.followPreview(30)
      intents.textChanged('b')
      flush()
      expect(state()).toMatchObject({ anchorLine: 30, leader: 'preview' })
    })

    it('lets a followed anchor move the source too', () => {
      const { intents, scrollSource } = setup()
      intents.textChanged('# a')
      intents.revealAnchor('a')
      intents.followPreview(8)
      expect(scrollSource).toHaveBeenCalledExactlyOnceWith(8)
    })

    it('brings a source that opens later to where the preview already is', () => {
      const { intents, scrollSource } = setup()
      intents.sourceShows(true)
      intents.textChanged('# a')
      intents.sourceShows(true)
      expect(scrollSource).not.toHaveBeenCalled()
      intents.revealAnchor('a')
      intents.followPreview(8)
      scrollSource.mockClear()
      intents.sourceShows(true)
      expect(scrollSource).toHaveBeenCalledExactlyOnceWith(8)
    })

    it('leads while the source is hidden, and takes it along when it is back', () => {
      const { intents, scrollSource, state } = setup()
      intents.sourceShows(false) // there is nothing to lead yet
      expect(state()).toEqual({ tag: 'empty' })
      intents.textChanged('# a')
      intents.followSource(35)
      intents.sourceShows(false)
      intents.followSource(97) // squeezed to nothing, it scrolls by itself
      expect(state()).toMatchObject({ leader: 'preview', anchorLine: 35 })
      intents.sourceShows(true)
      expect(scrollSource).toHaveBeenCalledExactlyOnceWith(35)
    })

    it('starts each document at the top with the source leading', () => {
      const { intents, state } = setup()
      intents.textChanged('a')
      intents.lead('preview')
      intents.followPreview(30)
      intents.clear()
      intents.textChanged('b')
      expect(state()).toMatchObject({ anchorLine: 1, leader: 'source' })
    })

    it('has nothing to scroll without a document', () => {
      const { intents, scrollSource, state } = setup()
      intents.lead('preview')
      intents.followPreview(3)
      intents.followSource(3)
      expect(scrollSource).not.toHaveBeenCalled()
      expect(state()).toEqual({ tag: 'empty' })
    })
  })

  describe('ticking a task', () => {
    const markdown = '# a\n\n- [ ] one\n- [ ] two'

    it('names the line as it was rendered, not as it is by now', () => {
      const { intents, toggleInSource } = setup()
      intents.textChanged(markdown)
      intents.textChanged('new line\n' + markdown)
      toggleInSource.mockReturnValue(false)
      intents.toggleTask(4)
      expect(toggleInSource).toHaveBeenCalledExactlyOnceWith(4, '- [ ] two')
    })

    it('shows the change at once', () => {
      const { intents, toggleInSource, pending, render } = setup()
      intents.textChanged(markdown)
      const ticked = markdown.replace('[ ] one', '[x] one')
      toggleInSource.mockImplementation(() => {
        intents.textChanged(ticked) // the editor reports its new text
        return true
      })
      intents.toggleTask(3)
      expect(render).toHaveBeenLastCalledWith(ticked)
      expect(pending).toHaveLength(0)
    })

    it('does not render when nothing changed', () => {
      const { intents, toggleInSource, render } = setup()
      intents.textChanged(markdown)
      toggleInSource.mockReturnValue(false)
      intents.toggleTask(3)
      expect(render).toHaveBeenCalledOnce()
    })

    it('ignores lines that are not there', () => {
      const { intents, toggleInSource } = setup()
      intents.toggleTask(1)
      intents.textChanged(markdown)
      intents.toggleTask(99)
      intents.toggleTask(Number.NaN)
      expect(toggleInSource).not.toHaveBeenCalled()
    })
  })

  it('shows a line, again each time it is asked to, and leads', () => {
    const { intents, state } = setup()
    intents.showLine(3) // there is nothing yet
    expect(state()).toEqual({ tag: 'empty' })
    intents.textChanged('# a')
    intents.sourceShows(false)
    intents.lead('source') // its cursor went along
    intents.showLine(3)
    const first = state()
    expect(first).toMatchObject({ leader: 'preview', target: { line: 3 } })
    intents.followSource(97)
    expect(state()).toBe(first)
    intents.showLine(3)
    expect(state()).not.toBe(first)
  })

  it('takes the cursor along to an anchor, and still leads', () => {
    const { intents, placeCursor, state } = setup()
    // Moving the cursor makes the source lead, as in the document view.
    placeCursor.mockImplementation(() => intents.lead('source'))
    intents.textChanged('text[^1]\n\n# There\n\n[^1]: A note.')
    intents.revealAnchor('there')
    expect(placeCursor).toHaveBeenCalledExactlyOnceWith(3)
    expect(state()).toMatchObject({ leader: 'preview', target: { id: 'user-content-there' } })
    intents.revealAnchor('fn-1')
    expect(placeCursor).toHaveBeenCalledOnce()
    expect(state()).toMatchObject({ target: { id: 'user-content-fn-1' } })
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
