import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorHandle } from '@/kit/editor-handle'
import { countWords } from '@/kit/words'
import { createEditorIntents } from './intent'
import { useEditor } from './model'

function fakeHandle(initial = 'hello world') {
  let text = initial
  let position = { line: 1, col: 1, cursors: 1, selected: 0 }
  const handle = {
    text: () => text,
    position: () => position,
    run: vi.fn(),
    revealLine: vi.fn(),
    placeCursor: vi.fn(),
    scrollToLine: vi.fn(),
    toggleTask: vi.fn(() => true),
    focus: vi.fn(),
  } satisfies EditorHandle
  return {
    ...handle,
    type: (next: string) => (text = next),
    moveTo: (next: Partial<typeof position>) => (position = { ...position, ...next }),
  }
}

function setup({ sourceHidden = false } = {}) {
  const pending: { task: () => void; ms: number }[] = []
  const showSource = vi.fn(() => sourceHidden)
  const intents = createEditorIntents({
    model: useEditor,
    countWords,
    showSource,
    schedule: (task, ms) => {
      const entry = { task, ms }
      pending.push(entry)
      return () => {
        const index = pending.indexOf(entry)
        if (index >= 0) pending.splice(index, 1)
      }
    },
  })
  const flush = () => pending.splice(0).forEach(({ task }) => task())
  return { intents, pending, flush, showSource }
}

const state = () => useEditor.getState().state

beforeEach(() => {
  useEditor.setState(useEditor.getInitialState(), true)
})

describe('editor intents', () => {
  it('has none when another document is shown, until its editor is there', () => {
    const { intents, pending } = setup()
    intents.detach()
    expect(state()).toEqual({ tag: 'detached' })
    const [first, second] = [fakeHandle(), fakeHandle()]
    const stop = intents.attach(first)
    intents.changed({ text: true })
    intents.detach()
    expect(state()).toEqual({ tag: 'detached' })
    expect(pending).toEqual([])
    intents.run('find')
    expect(first.run).not.toHaveBeenCalled()
    intents.attach(second)
    stop() // which was the other one's
    expect(state()).toMatchObject({ tag: 'attached' })
    intents.run('find')
    expect(second.run).toHaveBeenCalledExactlyOnceWith('find')
  })

  it('keeps the cursor on its line while the text is replaced, without showing the source', () => {
    const { intents, showSource } = setup()
    const change = vi.fn()
    intents.keepLine(change)
    expect(change).toHaveBeenCalledOnce()
    const editor = fakeHandle()
    intents.attach(editor)
    const { line } = editor.position()
    intents.keepLine(change)
    expect(change).toHaveBeenCalledTimes(2)
    expect(editor.revealLine).toHaveBeenCalledExactlyOnceWith(line)
    expect(change.mock.invocationCallOrder[1]).toBeLessThan(
      vi.mocked(editor.revealLine).mock.invocationCallOrder[0]!,
    )
    expect(showSource).not.toHaveBeenCalled()
  })

  it('knows the position and the size of the text once an editor attaches', () => {
    const { intents } = setup()
    expect(state()).toEqual({ tag: 'detached' })
    intents.attach(fakeHandle())
    expect(state()).toEqual({
      tag: 'attached',
      line: 1,
      col: 1,
      cursors: 1,
      selected: 0,
      words: 2,
      chars: 11,
    })
  })

  it('follows the cursor at once, and counts words when typing pauses', () => {
    const { intents, pending, flush } = setup()
    const editor = fakeHandle()
    intents.attach(editor)
    editor.type('hello big world')
    editor.moveTo({ line: 3, col: 7 })
    intents.changed({ text: true })
    expect(state()).toMatchObject({ line: 3, col: 7, words: 2 })
    expect(pending.map(({ ms }) => ms)).toEqual([250])
    flush()
    expect(state()).toMatchObject({ line: 3, words: 3, chars: 15 })
  })

  it('counts once per pause, not once per key', () => {
    const { intents, pending, flush } = setup()
    const editor = fakeHandle('')
    intents.attach(editor)
    for (const text of ['a', 'a b', 'a b c']) {
      editor.type(text)
      intents.changed({ text: true })
    }
    expect(pending).toHaveLength(1)
    flush()
    expect(state()).toMatchObject({ words: 3 })
  })

  it('does not count again when only the cursor moved', () => {
    const { intents, pending } = setup()
    const editor = fakeHandle()
    intents.attach(editor)
    editor.moveTo({ cursors: 3, selected: 4 })
    intents.changed({ text: false })
    expect(state()).toMatchObject({ cursors: 3, selected: 4 })
    expect(pending).toHaveLength(0)
  })

  it('detaches, dropping a pending count', () => {
    const { intents, pending } = setup()
    const detach = intents.attach(fakeHandle())
    intents.changed({ text: true })
    detach()
    expect(state()).toEqual({ tag: 'detached' })
    expect(pending).toHaveLength(0)
    detach()
    expect(state()).toEqual({ tag: 'detached' })
  })

  it('keeps the newer editor when an older one detaches late', () => {
    const { intents } = setup()
    const detachOld = intents.attach(fakeHandle('old'))
    const next = fakeHandle('the new one')
    intents.attach(next)
    detachOld()
    expect(state()).toMatchObject({ tag: 'attached', words: 3 })
    intents.focus()
    expect(next.focus).toHaveBeenCalled()
  })

  it('passes commands, reveals and focus on to the editor', () => {
    const { intents } = setup()
    const editor = fakeHandle()
    intents.attach(editor)
    intents.run('find')
    intents.revealLine(4, { col: 2, length: 3 })
    intents.focus()
    expect(editor.run).toHaveBeenCalledWith('find')
    expect(editor.revealLine).toHaveBeenCalledWith(4, { col: 2, length: 3 })
    expect(editor.focus).toHaveBeenCalled()
  })

  it('shows a hidden source column first, and acts once it can take the focus', () => {
    const { intents, flush } = setup({ sourceHidden: true })
    const editor = fakeHandle()
    intents.attach(editor)
    intents.run('find')
    expect(editor.run).not.toHaveBeenCalled()
    flush()
    expect(editor.run).toHaveBeenCalledExactlyOnceWith('find')
  })

  it('forgets a command whose editor went away while the column was opening', () => {
    const { intents, flush } = setup({ sourceHidden: true })
    const editor = fakeHandle()
    const detach = intents.attach(editor)
    intents.run('find')
    detach()
    flush()
    expect(editor.run).not.toHaveBeenCalled()
  })

  it('ignores everything while no editor is attached', () => {
    const { intents, showSource } = setup()
    intents.run('find')
    intents.revealLine(1)
    intents.focus()
    intents.changed({ text: true })
    expect(state()).toEqual({ tag: 'detached' })
    expect(showSource).not.toHaveBeenCalled()
  })
})
