// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '@/kit/settings'

const { run, openDialog } = vi.hoisted(() => ({ run: vi.fn(), openDialog: vi.fn() }))
vi.mock('./intent', () => ({ editorIntents: { run } }))
vi.mock('@/features/workbench/intent', () => ({ workbenchIntents: { openDialog } }))

import { useDocument } from '@/features/document/model'
import { useSettings } from '@/features/settings/model'
import { useEditor, type Editor } from './model'
import { EditorStatusView, readingMinutes } from './view'

type Attached = Extract<Editor, { tag: 'attached' }>

function show(editor: Partial<Attached> = {}, settings: Partial<Settings> = {}) {
  useSettings.getState().go({ tag: 'ready', settings: { ...DEFAULT_SETTINGS, ...settings } })
  useEditor.getState().go({
    tag: 'attached',
    line: 12,
    col: 4,
    cursors: 1,
    selected: 0,
    words: 1234,
    chars: 7000,
    ...editor,
  })
  return render(<EditorStatusView />).container.textContent
}

beforeEach(() => {
  useEditor.setState(useEditor.getInitialState(), true)
  useDocument.setState(useDocument.getInitialState(), true)
  run.mockClear()
  openDialog.mockClear()
})
afterEach(cleanup)

describe('EditorStatusView', () => {
  it('shows nothing without an open editor', () => {
    expect(render(<EditorStatusView />).container.textContent).toBe('')
  })

  it('shows the position, size, language and indentation', () => {
    const text = show()
    expect(text).toContain('Ln 12, Col 4')
    expect(text).toContain('1,234 words · ~7 min')
    expect(text).toContain('Markdown')
    expect(text).toContain('Spaces: 2')
    expect(text).not.toContain('selected')
    expect(text).not.toContain('cursors')
  })

  it.each([
    ['notes.md', 'markdown', 'Markdown'],
    ['a.svg', 'svg', 'SVG'],
    ['a.mmd', 'mermaid', 'Mermaid'],
    ['a.puml', 'plantuml', 'PlantUML'],
    ['a.json', 'text', 'JSON'],
    ['a.rtf', 'rtf', 'RTF'],
    ['x/Dockerfile', 'text', 'Dockerfile'],
    ['notes.txt', 'text', 'Plain text'],
    ['notes.text', 'text', 'Plain text'],
  ] as const)('names the language of %s', (path, kind, language) => {
    const { go } = useDocument.getState()
    const ref = { kind: 'local', path } as const
    go({ tag: 'loading', ref, title: path })
    go({
      ...{ tag: 'local', session: 1, title: path, ref, kind },
      ...{ dirty: false, saving: false, diskChanged: false, error: null },
    })
    show()
    expect(screen.getByText(language)).toBeTruthy()
  })

  it.each([
    [{ selected: 42 }, '42 selected'],
    [{ cursors: 3 }, '3 cursors'],
    [{ cursors: 3, selected: 9 }, '3 cursors, 9 selected'],
    [{ words: 1 }, '1 word · ~1 min'],
    [{ words: 0 }, '0 words'],
  ])('describes %j as “%s”', (editor, expected) => {
    expect(show(editor)).toContain(expected)
  })

  it('names tabs when indenting with them', () => {
    expect(show({}, { insertSpaces: false, tabSize: 4 })).toContain('Tab size: 4')
  })

  it('goes to a line from the position, and to the settings from the indentation', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: /Ln 12/ }))
    expect(run).toHaveBeenCalledExactlyOnceWith('go-to-line')
    fireEvent.click(screen.getByRole('button', { name: /Spaces/ }))
    expect(openDialog).toHaveBeenCalledExactlyOnceWith('settings')
  })
})

describe('readingMinutes', () => {
  it.each([
    [0, 0],
    [1, 1],
    [200, 1],
    [201, 2],
    [2000, 10],
  ])('%i words take %i min', (words, minutes) => {
    expect(readingMinutes(words)).toBe(minutes)
  })
})
