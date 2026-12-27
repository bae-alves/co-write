// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useDocument, type DocumentState } from '@/features/document/model'
import type { Project } from '@/features/project/model'
import { windowTitle, WindowTitle } from './WindowTitle'

const none: Project = { tag: 'none', error: null }
const folder: Project = {
  tag: 'open',
  name: 'notes',
  tree: [],
  file: null,
  collapsed: [],
  error: null,
}
const file = (dirty: boolean): DocumentState => ({
  tag: 'local',
  session: 1,
  ref: { kind: 'local', path: 'sub/a.md' },
  title: 'a.md',
  dirty,
  saving: false,
  diskChanged: false,
  saveError: null,
})
const shared: DocumentState = {
  tag: 'synced',
  session: 1,
  ref: { kind: 'remote', docId: 'd1' },
  title: 'Meeting',
  role: 'editor',
  peers: [],
}

afterEach(cleanup)

describe('windowTitle', () => {
  it.each([
    ['nothing open', { tag: 'empty' } as const, none, 'co-write'],
    ['only a folder', { tag: 'empty' } as const, folder, 'notes — co-write'],
    ['a saved file', file(false), folder, 'a.md — notes — co-write'],
    ['unsaved changes', file(true), folder, '● a.md — notes — co-write'],
    ['a shared document', shared, folder, 'Meeting — Shared — co-write'],
    [
      'a file being opened',
      { tag: 'loading', ref: { kind: 'local', path: 'a.md' }, title: 'a.md' } as const,
      folder,
      'a.md — notes — co-write',
    ],
  ])('names %s', (_name, document, project, expected) => {
    expect(windowTitle(document, project)).toBe(expected)
  })
})

describe('WindowTitle', () => {
  it('keeps the window title up to date', () => {
    render(<WindowTitle />)
    expect(document.title).toBe('co-write')
    act(() => {
      useDocument.getState().go({
        tag: 'loading',
        ref: { kind: 'local', path: 'a.md' },
        title: 'a.md',
      })
      useDocument.getState().go(file(true))
    })
    expect(document.title).toBe('● a.md — co-write')
  })
})
