// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Awareness } from 'y-protocols/awareness'
import * as Y from 'yjs'
import { useAccount } from '@/features/account/model'
import { editorIntents } from '@/features/editor/intent'
import { useEditor } from '@/features/editor/model'
import { previewIntents } from '@/features/preview/intent'
import { useProject } from '@/features/project/model'
import { useWorkbench } from '@/features/workbench/model'
import { documentIntents } from './intent'
import { useDocument, useTabs } from './model'
import type { LocalSession, RemoteSession } from './repository'
import { SourceView, TabBarView } from './view'

/** Sessions as the real ones are to the editor: texts that change on both sides. */
const base = (text: string) => {
  const doc = new Y.Doc()
  const ytext = doc.getText()
  ytext.insert(0, text)
  const read = () => ytext.toString()
  return {
    binding: { ytext, awareness: new Awareness(doc), undoManager: new Y.UndoManager(ytext) },
    text: read,
    onTextChange(listener: (text: string) => void) {
      const observer = () => listener(read())
      ytext.observe(observer)
      return () => ytext.unobserve(observer)
    },
    replaceText(next: string) {
      ytext.delete(0, ytext.length)
      ytext.insert(0, next)
    },
    flush: async () => {},
    close: async () => {},
  }
}
const local = (path: string): LocalSession => {
  const text = `${path}\nsecond\nthird`
  const session = base(text)
  return {
    ...session,
    ...{ kind: 'local', path, baseText: () => text, isDirty: () => session.text() !== text },
    ...{ save: async () => {}, saveUnchanged: async () => true, saveAs: async () => null },
    ...{ readDisk: async () => text, reload: session.replaceText, revert: session.replaceText },
  }
}
const remote = (docId: string): RemoteSession => ({
  ...base('shared'),
  ...{ kind: 'remote', docId, onStatus: () => () => {}, onSynced: () => () => {} },
  ...{ onClosed: () => () => {}, onPeers: () => () => {}, onRole: () => () => {} },
  ...{ fileName: () => null, onFileName: () => () => {}, fill: () => {} },
})

vi.mock('./repository', () => ({
  documentRepository: {
    openLocal: async (path: string) => {
      if (path === 'bad.md') throw new Error('It is gone')
      return local(path)
    },
    openRemote: async (docId: string) => remote(docId),
  },
}))

const open = async (...paths: string[]) => {
  for (const path of paths) await act(() => documentIntents.openLocal(path))
}
const tab = (name: string | RegExp) => screen.getByRole('tab', { name })

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn(async () => {}) as never
  // jsdom has no layout for CodeMirror to measure.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  useWorkbench.setState(useWorkbench.getInitialState(), true)
  useWorkbench.getState().go({
    ...{ tag: 'ready', sidebar: 'files', dialog: null },
    columns: { files: true, source: true, preview: true },
  })
  useProject.setState(useProject.getInitialState(), true)
  useAccount.setState({ state: { tag: 'signedIn', username: 'ana', token: 't' } })
})
afterEach(async () => {
  cleanup()
  await documentIntents.closeAll()
  vi.restoreAllMocks()
})

describe('the tab bar', () => {
  it('is only there when something is open', async () => {
    const { container } = render(<TabBarView />)
    expect(container.innerHTML).toBe('')
    await open('docs/a.md')
    expect(within(screen.getByRole('tablist')).getAllByRole('tab')).toHaveLength(1)
  })

  it('says what is open, which is shown, and what is not saved', async () => {
    render(<TabBarView />)
    await open('docs/a.md', 'b.md')
    await act(() => documentIntents.openRemote('d1', 'Notes', 'viewer'))
    expect(screen.getAllByRole('tab').map((t) => t.getAttribute('title'))).toEqual([
      'docs/a.md',
      'b.md',
      'Shared / Notes',
    ])
    expect(tab(/Notes/).getAttribute('aria-selected')).toBe('true')
    expect(tab(/Notes/).textContent).toContain('read-only')
    expect(tab('a.md').getAttribute('aria-selected')).toBe('false')
    await open('b.md')
    act(() => documentIntents.binding()!.ytext.insert(0, '!'))
    expect(tab('b.md, unsaved').getAttribute('aria-selected')).toBe('true')
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts.at(-1)).toBe(
      tab('b.md, unsaved').parentElement,
    )
  })

  it('shows a tab that is clicked, and closes it by its button or the middle one', async () => {
    render(<TabBarView />)
    await open('a.md', 'b.md', 'c.md')
    fireEvent.click(tab('a.md'))
    expect(useDocument.getState().state).toMatchObject({ title: 'a.md' })
    fireEvent.click(screen.getByRole('button', { name: 'Close b.md' }))
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    fireEvent(tab('c.md'), new MouseEvent('auxclick', { bubbles: true, button: 2 }))
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    fireEvent(tab('c.md'), new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['a.md'])
  })

  it('has one stop for the Tab key, from where the arrows go on', async () => {
    render(<TabBarView />)
    await open('a.md', 'b.md', 'c.md')
    expect(screen.getAllByRole('tab').map((t) => t.tabIndex)).toEqual([-1, -1, 0])
    tab('c.md').focus()
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key })
    press('ArrowRight')
    expect(document.activeElement).toBe(tab('a.md'))
    press('ArrowLeft')
    press('ArrowLeft')
    expect(document.activeElement).toBe(tab('b.md'))
    press('Home')
    expect(document.activeElement).toBe(tab('a.md'))
    press('End')
    expect(document.activeElement).toBe(tab('c.md'))
    expect(useDocument.getState().state).toMatchObject({ title: 'c.md' })
    press('ArrowLeft')
    press('Delete')
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['a.md', 'c.md'])
    expect(document.activeElement).toBe(tab('c.md'))
  })
})

describe('the source column', () => {
  const editors = () => screen.queryAllByRole('textbox', { hidden: true })
  const shown = () => editors().filter((editor) => !editor.closest('[inert]'))

  it('keeps an editor for each document, of which one is shown', async () => {
    render(<SourceView />)
    expect(screen.getByText(/Open a file/)).toBeTruthy()
    await open('a.md')
    const a = editors()[0]!
    await open('b.md')
    expect(editors()).toHaveLength(2)
    expect(shown().map((editor) => editor.textContent)).toEqual(['b.mdsecondthird'])
    act(() => documentIntents.cycle(1))
    expect(shown()).toEqual([a])
    expect(document.activeElement).toBe(a)
    await act(() => documentIntents.close())
    expect(editors()).toHaveLength(1)
    expect(a.isConnected).toBe(false)
  })

  it('takes the commands of the menus to the editor that is shown', async () => {
    render(<SourceView />)
    await open('a.md', 'b.md')
    act(() => editorIntents.revealLine(3))
    expect(useEditor.getState().state).toMatchObject({ tag: 'attached', line: 3 })
    act(() => documentIntents.cycle(1))
    expect(useEditor.getState().state).toMatchObject({ tag: 'attached', line: 1 })
    act(() => documentIntents.cycle(1))
    expect(useEditor.getState().state).toMatchObject({ tag: 'attached', line: 3 })
  })

  it('goes to the place it was opened at, in a new editor and in one that is there', async () => {
    render(<SourceView />)
    await act(() => documentIntents.openLocal('a.md', { line: 2 }))
    expect(useEditor.getState().state).toMatchObject({ line: 2 })
    await open('b.md')
    await act(() => documentIntents.openLocal('a.md', { line: 3 }))
    expect(useEditor.getState().state).toMatchObject({ line: 3 })
  })

  it('leaves the preview alone when a document in the background changes', async () => {
    render(<SourceView />)
    await open('a.md')
    const { ytext } = documentIntents.binding()!
    await open('b.md')
    const followed = vi.spyOn(previewIntents, 'followSource')
    const changed = vi.spyOn(editorIntents, 'changed')
    act(() => ytext.insert(0, 'more\n'))
    const [a, b] = editors().map((editor) => editor.closest('.cm-scroller')!)
    fireEvent.scroll(a!)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(followed).not.toHaveBeenCalled()
    expect(changed).not.toHaveBeenCalled()
    fireEvent.scroll(b!)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(followed).toHaveBeenCalledOnce()
  })

  it('says what keeps a document from being shown, over the others', async () => {
    render(<SourceView />)
    await open('a.md', 'bad.md')
    expect(screen.getByText('It is gone')).toBeTruthy()
    expect(editors()).toHaveLength(1)
    expect(shown()).toEqual([])
    act(() => documentIntents.cycle(1))
    expect(screen.queryByText('It is gone')).toBeNull()
    expect(shown()).toHaveLength(1)
  })

  it('lets readers of a shared document read', async () => {
    render(<SourceView />)
    await act(() => documentIntents.openRemote('d1', 'Notes', 'viewer'))
    expect(shown()[0]!.getAttribute('aria-readonly')).toBe('true')
    await open('a.md')
    expect(shown()[0]!.getAttribute('aria-readonly')).toBeNull()
    expect(useTabs.getState().state).toMatchObject({ tabs: [{ readOnly: true }, {}] })
  })
})
