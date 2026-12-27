// @vitest-environment jsdom
import { commandById } from '@co-write/shared'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const toggle = vi.hoisted(() => vi.fn())
vi.mock('./intent', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  workbenchIntents: { toggle },
}))

import { useDocument, type DocumentState } from '@/features/document/model'
import type { Project } from '@/features/project/model'
import { useWorkbench } from './model'
import { ColumnToggles, windowTitle, WindowTitle } from './view'

const show = (files: boolean, source: boolean, preview: boolean) => {
  useWorkbench.setState(useWorkbench.getInitialState(), true)
  useWorkbench.getState().go({ tag: 'ready', columns: { files, source, preview }, dialog: null })
}

beforeEach(() => toggle.mockClear())
afterEach(cleanup)

describe('ColumnToggles', () => {
  it('shows which columns are visible', () => {
    show(true, false, true)
    render(<ColumnToggles />)
    expect(screen.getByRole('button', { name: 'Toggle Files' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(screen.getByRole('button', { name: 'Toggle Source' }).getAttribute('aria-pressed')).toBe(
      'false',
    )
    expect(
      screen.getByRole('button', { name: 'Toggle Preview' }).getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('shows the shortcut the command catalog gives each toggle', () => {
    show(true, true, true)
    render(<ColumnToggles />)
    for (const [name, id] of [
      ['Toggle Files', 'toggle-files'],
      ['Toggle Source', 'toggle-source'],
      ['Toggle Preview', 'toggle-preview'],
    ] as const) {
      expect(screen.getByRole('button', { name }).title).toBe(
        `${name} (${commandById(id).accelerator})`,
      )
    }
  })

  it('turns clicks into toggle intents', () => {
    show(true, true, true)
    render(<ColumnToggles />)
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Preview' }))
    expect(toggle).toHaveBeenCalledWith('preview')
  })

  it('marks the last content column as locked', () => {
    show(true, true, false)
    render(<ColumnToggles />)
    expect(
      screen.getByRole('button', { name: 'Toggle Source' }).getAttribute('aria-disabled'),
    ).toBe('true')
    expect(screen.getByRole('button', { name: 'Toggle Files' }).getAttribute('aria-disabled')).toBe(
      'false',
    )
  })
})

const none: Project = { tag: 'none', error: null, recent: [] }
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
  kind: 'markdown',
  dirty,
  saving: false,
  diskChanged: false,
  error: null,
})
const shared: DocumentState = {
  tag: 'synced',
  session: 1,
  ref: { kind: 'remote', docId: 'd1' },
  title: 'Meeting',
  role: 'editor',
  peers: [],
}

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
