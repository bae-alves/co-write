// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { workbenchIntents } from '@/features/workbench/intent'
import { useWorkbench } from '@/features/workbench/model'
import { projectIntents } from './intent'
import { useProject, type Project } from './model'
import { FilesView, RenameDialog } from './view'

const open: Extract<Project, { tag: 'open' }> = {
  tag: 'open',
  name: 'notes',
  tree: [
    {
      name: 'docs',
      path: 'docs',
      kind: 'dir',
      children: [{ name: 'a.b.md', path: 'docs/a.b.md', kind: 'file' }],
    },
  ],
  file: null,
  collapsed: [],
  error: null,
}
const dialog = () => {
  const { state } = useWorkbench.getState()
  return state.tag === 'ready' ? state.dialog : null
}

beforeEach(() => {
  useWorkbench.setState(useWorkbench.getInitialState(), true)
  useProject.setState({ state: open })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('files column', () => {
  it('asks for a new name on F2', () => {
    render(<FilesView />)
    fireEvent.keyDown(screen.getByTitle('docs/a.b.md'), { key: 'F2' })
    expect(dialog()).toMatchObject({ kind: 'rename', path: 'docs/a.b.md' })
  })

  it('offers the recent folders while nothing is open', () => {
    const openRecent = vi.spyOn(projectIntents, 'openRecent').mockResolvedValue()
    vi.spyOn(projectIntents, 'restore').mockResolvedValue()
    const recent = [{ id: 'a1', name: 'notes', path: '~/work/notes' }]
    useProject.setState({ state: { tag: 'none', error: null, recent } })
    render(<FilesView />)
    fireEvent.click(screen.getByRole('button', { name: 'notes' }))
    expect(screen.getByTitle('~/work/notes')).toBeTruthy()
    expect(openRecent).toHaveBeenCalledExactlyOnceWith('a1')
  })

  it('shows the menu of a file, and not the usual one', () => {
    const showFileMenu = vi.spyOn(projectIntents, 'showFileMenu').mockResolvedValue()
    render(<FilesView />)
    expect(fireEvent.contextMenu(screen.getByTitle('docs/a.b.md'))).toBe(false)
    expect(showFileMenu).toHaveBeenCalledExactlyOnceWith('docs/a.b.md')
  })

  it('does not when only the file is open, not its folder', () => {
    useProject.setState({ state: { ...open, file: 'docs/a.b.md' } })
    render(<FilesView />)
    fireEvent.keyDown(screen.getByTitle('docs/a.b.md'), { key: 'F2' })
    expect(dialog()).toBeNull()
  })
})

describe('rename dialog', () => {
  it('starts with the path, its name selected without the extension, and renames', async () => {
    const renameFile = vi.spyOn(projectIntents, 'renameFile').mockResolvedValue('exists')
    workbenchIntents.openDialog('rename', 'docs/a.b.md')
    render(<RenameDialog path="docs/a.b.md" busy={false} error={null} onClose={() => {}} />)
    const field = screen.getByLabelText<HTMLInputElement>('New name')
    expect(field.value).toBe('docs/a.b.md')
    expect(document.activeElement).toBe(field)
    expect(field.value.slice(field.selectionStart!, field.selectionEnd!)).toBe('a.b')
    fireEvent.change(field, { target: { value: 'c.md' } })
    fireEvent.submit(field.form!)
    expect(renameFile).toHaveBeenCalledExactlyOnceWith('docs/a.b.md', 'c.md')
    await vi.waitFor(() => expect(dialog()).toMatchObject({ error: 'exists' }))
  })
})
