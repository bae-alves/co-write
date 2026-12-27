// @vitest-environment jsdom
import { history, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, expect, it, vi } from 'vitest'
import { imageInput } from './image-input'

let view: EditorView
const png = new File(['png'], 'a.png', { type: 'image/png' })
const text = new File(['text'], 'a.txt', { type: 'text/plain' })

/** An editor whose images are ready when `done` is called with their Markdown. */
function open(doc: string, { cursor = doc.length, readOnly = false } = {}) {
  const pending: ((markdown: string | null) => void)[] = []
  const add = vi.fn<(files: readonly File[]) => Promise<string | null>>(
    () => new Promise((resolve) => pending.push(resolve)),
  )
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      selection: { anchor: cursor },
      extensions: [imageInput(add), history(), EditorState.readOnly.of(readOnly)],
    }),
  })
  const done = async (markdown: string | null, which = 0) => {
    pending.splice(which, 1)[0]?.(markdown)
    await Promise.resolve()
    await Promise.resolve()
  }
  return { add, done }
}

/** Sends a paste or drop to the editor. False if the editor took it over. */
function send(type: 'paste' | 'drop', files: File[], plain = '') {
  const data = { files, getData: (kind: string) => (kind === 'text/plain' ? plain : ''), types: [] }
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 1, clientY: 1 })
  Object.defineProperty(event, type === 'paste' ? 'clipboardData' : 'dataTransfer', { value: data })
  return view.contentDOM.dispatchEvent(event)
}
const shown = () => view.state.doc.toString()

afterEach(() => view.destroy())

it('puts a pasted image at the cursor, with the cursor behind it', async () => {
  const { add, done } = open('ab', { cursor: 1 })
  expect(send('paste', [png])).toBe(false)
  expect(add).toHaveBeenCalledExactlyOnceWith([png])
  expect(shown()).toBe('ab')
  await done('![](x.png)')
  expect(shown()).toBe('a![](x.png)b')
  expect(view.state.selection.main.head).toBe(11)
  undo(view)
  expect(shown()).toBe('ab')
})

it('replaces what is selected', async () => {
  const { done } = open('abc')
  view.dispatch({ selection: { anchor: 1, head: 2 } })
  send('paste', [png])
  await done('IMG')
  expect(shown()).toBe('aIMGc')
})

it('puts a dropped image where it was dropped', async () => {
  const { done } = open('abcdef', { cursor: 0 })
  vi.spyOn(view, 'posAtCoords').mockReturnValue(3)
  expect(send('drop', [png])).toBe(false)
  await done('IMG')
  expect(shown()).toBe('abcIMGdef')
})

it('finds its place again after typing in the meantime', async () => {
  const { done } = open('ab', { cursor: 1 })
  send('paste', [png])
  view.dispatch({ changes: { from: 0, insert: 'before ' } })
  view.dispatch({ changes: { from: view.state.doc.length, insert: ' after' } })
  view.dispatch({ selection: { anchor: 0 } })
  await done('IMG')
  expect(shown()).toBe('before aIMGb after')
  expect(view.state.selection.main.head).toBe(0) // the cursor has moved on; leave it there
})

it('keeps two images in the order they came', async () => {
  const { done } = open('')
  send('paste', [png])
  send('paste', [png])
  await done('ONE')
  await done('TWO')
  expect(shown()).toBe('ONETWO')
})

it('keeps that order when the second is ready first, before what was typed since', async () => {
  const { done } = open('')
  send('paste', [png])
  view.dispatch({ changes: { from: 0, insert: '.' }, selection: { anchor: 1 } })
  send('paste', [png])
  await done('ONE', 1)
  expect(shown()).toBe('.ONE')
  await done('TWO')
  expect(shown()).toBe('TWO.ONE')
  view.dispatch({ changes: { from: 0, to: view.state.doc.length }, selection: { anchor: 0 } })
  send('paste', [png])
  send('paste', [png])
  await done('LATE', 1)
  await done('EARLY')
  expect(shown()).toBe('EARLYLATE')
})

it('inserts nothing when that failed, or when another document is open by then', async () => {
  const { done } = open('ab')
  send('paste', [png])
  await done(null)
  expect(shown()).toBe('ab')
  send('paste', [png])
  const dispatch = vi.spyOn(view, 'dispatch')
  view.destroy()
  await done('IMG')
  expect(dispatch).not.toHaveBeenCalled()
})

it('leaves text, other files and read-only documents to the editor', () => {
  const { add } = open('ab')
  send('paste', [png], 'cells of a spreadsheet, which come with a picture')
  send('paste', [text])
  send('paste', [])
  expect(add).not.toHaveBeenCalled()
  view.destroy()
  const readOnly = open('ab', { readOnly: true })
  send('paste', [png])
  expect(readOnly.add).not.toHaveBeenCalled()
})
