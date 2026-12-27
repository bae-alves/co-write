import type { FileMenuChoice, ProjectInfo } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Place } from '@/kit/editor-handle'
import { createProjectIntents, normalizeFileName } from './intent'
import { useProject } from './model'
import type { ProjectRepository } from './repository'

const info: ProjectInfo = {
  name: 'notes',
  tree: [
    {
      name: 'docs',
      path: 'docs',
      kind: 'dir',
      children: [{ name: 'a.md', path: 'docs/a.md', kind: 'file' }],
    },
    { name: 'readme.md', path: 'readme.md', kind: 'file' },
  ],
}

const recent = [{ id: 'a1', name: 'notes', path: '~/notes' }]

function setup(overrides: Partial<ProjectRepository> = {}) {
  const repository: ProjectRepository = {
    pickAndOpen: vi.fn(async () => info),
    openRecent: vi.fn(async () => info),
    recent: vi.fn(async () => recent),
    onRecentChosen: vi.fn(() => () => {}),
    current: vi.fn(async () => null),
    pickFile: vi.fn(async () => null),
    openFileFolder: vi.fn(async () => info),
    createFile: vi.fn(async () => {}),
    renameFile: vi.fn(async () => {}),
    showFileMenu: vi.fn(async () => null),
    trashFile: vi.fn(async () => {}),
    onChange: vi.fn(() => () => {}),
    rememberFile: vi.fn(),
    rememberedFile: vi.fn(() => null),
    ...overrides,
  }
  const documents = {
    openLocal: vi.fn<(path: string, at?: Place) => Promise<void>>(async () => {}),
    fileChangedOnDisk: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    whileMoving: vi.fn(async (_to: string, move: () => Promise<void>) => move()),
    leaveProject: vi.fn(async () => {}),
    renamed: vi.fn(),
    flush: vi.fn(async () => {}),
    saveAs: vi.fn<(moved: (project: ProjectInfo) => void) => Promise<void>>(async () => {}),
  }
  const assets = { changed: vi.fn(), clear: vi.fn() }
  const pdf = { changed: vi.fn() }
  const revealSource = vi.fn()
  const hideFiles = vi.fn()
  const askForName = vi.fn()
  const openPath = vi.fn((): string | null => null)
  const intents = createProjectIntents({
    model: useProject,
    repository,
    documents,
    assets,
    pdf,
    openPath,
    revealSource,
    hideFiles,
    askForName,
  })
  return {
    intents,
    repository,
    documents,
    assets,
    pdf,
    openPath,
    revealSource,
    hideFiles,
    askForName,
  }
}

const state = () => useProject.getState().state

beforeEach(() => {
  useProject.setState(useProject.getInitialState(), true)
})

describe('project intents', () => {
  it('opens a folder and closes the previous document', async () => {
    const { intents, documents } = setup()
    await intents.openFolder()
    expect(state()).toEqual({
      tag: 'open',
      name: 'notes',
      tree: info.tree,
      file: null,
      collapsed: [],
      error: null,
    })
    expect(documents.leaveProject).toHaveBeenCalledOnce()
  })

  it('passes on changed files, and forgets the images of the folder it leaves', async () => {
    const { intents, documents, assets, pdf } = setup()
    await intents.openFolder()
    expect(assets.clear).toHaveBeenCalledOnce()
    intents.applyChange({ kind: 'file', path: 'img/a.png' })
    expect(assets.changed).toHaveBeenCalledExactlyOnceWith('img/a.png')
    expect(pdf.changed).toHaveBeenCalledExactlyOnceWith('img/a.png')
    expect(documents.fileChangedOnDisk).toHaveBeenCalledExactlyOnceWith('img/a.png')
  })

  describe('a file picked on its own', () => {
    const alone: ProjectInfo = {
      name: 'other',
      tree: [{ name: 'readme.md', path: 'readme.md', kind: 'file' }],
      file: 'readme.md',
    }

    it('replaces the folder, and a document of the same name', async () => {
      const kit = setup({ pickFile: async () => ({ path: 'readme.md', project: alone }) })
      await kit.intents.openFolder()
      kit.documents.leaveProject.mockClear()
      kit.assets.clear.mockClear()
      await kit.intents.pickFile()
      expect(state()).toMatchObject({ tag: 'open', name: 'other', file: 'readme.md' })
      expect(kit.documents.leaveProject).toHaveBeenCalledOnce()
      expect(kit.assets.clear).toHaveBeenCalledOnce()
      expect(kit.documents.openLocal).toHaveBeenCalledExactlyOnceWith('readme.md', undefined)
      expect(kit.documents.leaveProject.mock.invocationCallOrder[0]).toBeLessThan(
        kit.documents.openLocal.mock.invocationCallOrder[0]!,
      )
      expect(kit.revealSource).toHaveBeenCalled()
    })

    it('opens in the folder it is in, which stays as it is', async () => {
      const kit = setup({ pickFile: async () => ({ path: 'docs/a.md', project: info }) })
      await kit.intents.openFolder()
      kit.intents.toggleFolder('docs')
      const before = state()
      kit.assets.clear.mockClear()
      await kit.intents.pickFile()
      expect(state()).toEqual(before)
      expect(kit.assets.clear).not.toHaveBeenCalled()
      expect(kit.documents.openLocal).toHaveBeenCalledExactlyOnceWith('docs/a.md', undefined)
    })

    it('changes nothing if cancelled, and says why it could not be opened', async () => {
      const kit = setup()
      await kit.intents.openFolder()
      const before = state()
      await kit.intents.pickFile()
      expect(state()).toEqual(before)
      vi.mocked(kit.repository.pickFile).mockRejectedValueOnce(new Error('not a document'))
      await kit.intents.pickFile()
      expect(state()).toEqual({ ...before, error: 'not a document' })
      expect(kit.documents.openLocal).not.toHaveBeenCalled()
    })
  })

  describe('recent folders', () => {
    it('are offered while nothing is open', async () => {
      const { intents, repository } = setup()
      await intents.restore()
      expect(state()).toEqual({ tag: 'none', error: null, recent })
      vi.mocked(repository.pickAndOpen).mockResolvedValueOnce(null)
      await intents.openFolder()
      expect(state()).toEqual({ tag: 'none', error: null, recent })
    })

    it('are not looked up when something is open, or was opened meanwhile', async () => {
      const { intents, repository } = setup({ current: async () => info })
      await intents.restore()
      expect(repository.recent).not.toHaveBeenCalled()

      useProject.setState(useProject.getInitialState(), true)
      const answer = Promise.withResolvers<typeof recent>()
      const slow = setup({ recent: () => answer.promise })
      const restoring = slow.intents.restore()
      await slow.intents.openFolder()
      answer.resolve(recent)
      await restoring
      expect(state()).toMatchObject({ tag: 'open' })
    })

    it('are none if main can’t say', async () => {
      const { intents } = setup({ recent: () => Promise.reject(new Error('no')) })
      await intents.restore()
      expect(state()).toEqual({ tag: 'none', error: null, recent: [] })
    })

    it('open like a picked one: after the draft is written, in place of what was open', async () => {
      const order: string[] = []
      const kit = setup({
        openRecent: vi.fn(async () => {
          order.push('open')
          return info
        }),
      })
      kit.documents.flush.mockImplementation(async () => void order.push('flush'))
      kit.documents.leaveProject.mockImplementation(async () => void order.push('close'))
      await kit.intents.openRecent('a1')
      expect(kit.repository.openRecent).toHaveBeenCalledExactlyOnceWith('a1')
      expect(order).toEqual(['flush', 'open', 'close'])
      expect(kit.assets.clear).toHaveBeenCalledOnce()
      expect(state()).toMatchObject({ tag: 'open', name: 'notes' })
    })

    it('that are gone leave everything as it was, and say so', async () => {
      const kit = setup()
      await kit.intents.openFolder()
      const before = state()
      vi.mocked(kit.repository.openRecent).mockRejectedValueOnce(new Error('no longer there'))
      await kit.intents.openRecent('a1')
      expect(state()).toEqual({ ...before, error: 'no longer there' })
    })

    it('are opened when chosen in the menu bar, until told to stop', async () => {
      let choose: (id: string) => void = () => {}
      const stopChanges = vi.fn()
      const stopChoices = vi.fn()
      const { intents, repository } = setup({
        onChange: () => stopChanges,
        onRecentChosen: (listener) => {
          choose = listener
          return stopChoices
        },
      })
      const stop = intents.listen()
      choose('a1')
      expect(repository.openRecent).not.toHaveBeenCalled() // the draft goes first
      await vi.waitFor(() => expect(repository.openRecent).toHaveBeenCalledWith('a1'))
      stop()
      expect(stopChanges).toHaveBeenCalledOnce()
      expect(stopChoices).toHaveBeenCalledOnce()
    })
  })

  it('writes the draft before another folder or file is picked, as it belongs to this one', async () => {
    const order: string[] = []
    const picked = async () => {
      order.push('pick')
      return null
    }
    const kit = setup({ pickAndOpen: picked, pickFile: picked })
    kit.documents.flush.mockImplementation(async () => void order.push('flush'))
    await kit.intents.openFolder()
    await kit.intents.pickFile()
    expect(order).toEqual(['flush', 'pick', 'flush', 'pick'])
  })

  it('picks one thing at a time', async () => {
    const kit = setup()
    await Promise.all([kit.intents.pickFile(), kit.intents.openFolder(), kit.intents.pickFile()])
    expect(kit.repository.pickFile).toHaveBeenCalledOnce()
    expect(kit.repository.pickAndOpen).not.toHaveBeenCalled()
  })

  it('follows a file that was saved elsewhere', async () => {
    const kit = setup()
    await kit.intents.openFolder()
    kit.assets.clear.mockClear()
    await kit.intents.saveFileAs()
    const [moved] = kit.documents.saveAs.mock.calls[0]!
    moved({ ...info, tree: [] })
    expect(state()).toMatchObject({ name: 'notes', tree: [], file: null })
    expect(kit.assets.clear).not.toHaveBeenCalled()
    moved({ name: 'docs', tree: [], file: 'copy.md' })
    expect(state()).toMatchObject({ name: 'docs', file: 'copy.md' })
    expect(kit.assets.clear).toHaveBeenCalledOnce() // their paths are from the old place
  })

  it('returns to the previous state when the picker is cancelled', async () => {
    const { intents, repository, documents } = setup()
    await intents.openFolder()
    vi.mocked(repository.pickAndOpen).mockResolvedValueOnce(null)
    documents.close.mockClear()
    await intents.openFolder()
    expect(state()).toMatchObject({ tag: 'open', name: 'notes' })
    expect(documents.close).not.toHaveBeenCalled()
  })

  it('reports a failure to open', async () => {
    const { intents } = setup({
      pickAndOpen: async () => {
        throw new Error('nope')
      },
    })
    await intents.openFolder()
    expect(state()).toEqual({ tag: 'none', error: 'nope', recent: [] })
  })

  it('restores the folder main already has open', async () => {
    const { intents } = setup({ current: async () => info })
    await intents.restore()
    expect(state()).toMatchObject({ tag: 'open', name: 'notes' })
  })

  it('opens the file again that was open before a reload, leaving the columns as they are', async () => {
    const { intents, documents, revealSource } = setup({
      current: async () => info,
      rememberedFile: () => 'docs/a.md',
    })
    await intents.restore()
    expect(documents.openLocal).toHaveBeenCalledExactlyOnceWith('docs/a.md')
    expect(revealSource).not.toHaveBeenCalled()
  })

  it('does not open a remembered file that is gone, or without a folder', async () => {
    const gone = setup({ current: async () => info, rememberedFile: () => 'docs/gone.md' })
    await gone.intents.restore()
    expect(gone.documents.openLocal).not.toHaveBeenCalled()
    useProject.setState(useProject.getInitialState(), true)
    const none = setup({ rememberedFile: () => 'docs/a.md' })
    await none.intents.restore()
    expect(none.documents.openLocal).not.toHaveBeenCalled()
  })

  it('remembers the open local file, or that there is none', () => {
    const { intents, repository, openPath } = setup()
    openPath.mockReturnValue('docs/a.md')
    intents.rememberOpenFile()
    expect(repository.rememberFile).toHaveBeenLastCalledWith('docs/a.md')
    openPath.mockReturnValue(null)
    intents.rememberOpenFile()
    expect(repository.rememberFile).toHaveBeenLastCalledWith(null)
  })

  it('file mode: shows only the file, with the files column hidden', async () => {
    const fileMode: ProjectInfo = {
      name: 'notes',
      tree: [{ name: 'readme.md', path: 'readme.md', kind: 'file' }],
      file: 'readme.md',
    }
    const { intents, repository, documents, hideFiles } = setup({ current: async () => fileMode })
    await intents.restore()
    expect(state()).toMatchObject({ tag: 'open', file: 'readme.md', tree: fileMode.tree })
    expect(hideFiles).toHaveBeenCalled()
    expect(documents.openLocal).toHaveBeenCalledWith('readme.md', undefined)
    expect(await intents.createFile('other')).toBe('Open a folder first.')
    await intents.trashFile('readme.md')
    expect(vi.mocked(repository.trashFile)).not.toHaveBeenCalled()

    await intents.openFileFolder()
    expect(state()).toMatchObject({ tag: 'open', file: null, tree: info.tree })
    expect(documents.close).not.toHaveBeenCalled()
  })

  it('folder mode does not hide the files column', async () => {
    const { intents, hideFiles } = setup({ current: async () => info })
    await intents.restore()
    expect(hideFiles).not.toHaveBeenCalled()
  })

  it('applies tree changes and forwards file changes to the document', async () => {
    const { intents, documents } = setup()
    await intents.openFolder()
    intents.applyChange({ kind: 'tree', tree: [] })
    expect(state()).toMatchObject({ tree: [] })
    intents.applyChange({ kind: 'file', path: 'readme.md' })
    expect(documents.fileChangedOnDisk).toHaveBeenCalledWith('readme.md')
  })

  it('folds and unfolds folders', async () => {
    const { intents } = setup()
    await intents.openFolder()
    intents.toggleFolder('docs')
    expect(state()).toMatchObject({ collapsed: ['docs'] })
    intents.toggleFolder('docs')
    expect(state()).toMatchObject({ collapsed: [] })
  })

  it('opens files and brings the source column back', async () => {
    const { intents, documents, revealSource } = setup()
    await intents.openFile('docs/a.md')
    expect(revealSource).toHaveBeenCalled()
    expect(documents.openLocal).toHaveBeenLastCalledWith('docs/a.md', undefined)
    await intents.openFile('docs/a.md', { line: 3, match: { col: 2, length: 4 } })
    expect(documents.openLocal).toHaveBeenLastCalledWith('docs/a.md', {
      line: 3,
      match: { col: 2, length: 4 },
    })
  })

  it('leaves the columns alone for files that have only one', async () => {
    const { intents, documents, revealSource } = setup()
    for (const path of ['paper.pdf', 'data.json']) {
      await intents.openFile(path)
      expect(documents.openLocal).toHaveBeenLastCalledWith(path, undefined)
    }
    expect(revealSource).not.toHaveBeenCalled()
  })

  it('creates and opens a new file', async () => {
    const { intents, repository, documents } = setup()
    await intents.openFolder()
    expect(await intents.createFile('ideas/today')).toBeNull()
    expect(repository.createFile).toHaveBeenCalledWith('ideas/today.md')
    expect(documents.openLocal).toHaveBeenCalledWith('ideas/today.md', undefined)
  })

  it('explains why a file could not be created', async () => {
    const { intents } = setup({
      createFile: async () => {
        throw new Error(
          "Error invoking remote method 'file:create': Error: EEXIST: file already exists",
        )
      },
    })
    expect(await intents.createFile('a.md')).toBe('Open a folder first.')
    await intents.openFolder()
    expect(await intents.createFile('..')).toBe('Enter a file name inside the project.')
    expect(await intents.createFile('a.md')).toBe('EEXIST: file already exists')
  })
})

describe('trashing files', () => {
  it('moves a file to the trash at once and drops it from the list, with folders it emptied', async () => {
    const { intents, repository, documents } = setup()
    await intents.openFolder()
    documents.close.mockClear()
    await intents.trashFile('docs/a.md')
    expect(repository.trashFile).toHaveBeenCalledWith('docs/a.md')
    expect(documents.close).not.toHaveBeenCalled()
    expect(state()).toMatchObject({ tree: [{ path: 'readme.md' }], error: null })
  })

  it('closes the open file first, so its draft is flushed before it goes', async () => {
    const order: string[] = []
    const { intents, documents, openPath } = setup({
      trashFile: vi.fn(async () => void order.push('trash')),
    })
    await intents.openFolder()
    openPath.mockReturnValue('readme.md')
    documents.close.mockImplementation(async () => void order.push('close'))
    await intents.trashFile('readme.md')
    expect(order).toEqual(['close', 'trash'])
  })

  it('reopens the file and explains when it could not be trashed', async () => {
    const { intents, documents, openPath } = setup({
      trashFile: async () => {
        throw new Error("Error invoking remote method 'file:trash': Error: Failed to move item")
      },
    })
    await intents.openFolder()
    openPath.mockReturnValue('readme.md')
    await intents.trashFile('readme.md')
    expect(state()).toMatchObject({ tree: info.tree, error: 'Failed to move item' })
    expect(documents.openLocal).toHaveBeenCalledWith('readme.md', undefined)
    intents.applyChange({ kind: 'tree', tree: info.tree })
    expect(state()).toMatchObject({ error: null })
  })
})

describe('the menu of a file', () => {
  const choosing = async (choice: FileMenuChoice | null) => {
    const kit = setup({ showFileMenu: vi.fn(async () => choice) })
    await kit.intents.openFolder()
    await kit.intents.showFileMenu('docs/a.md')
    expect(kit.repository.showFileMenu).toHaveBeenCalledExactlyOnceWith('docs/a.md')
    return kit
  }

  it('opens the file, asks for a new name or trashes it', async () => {
    expect((await choosing('open')).documents.openLocal).toHaveBeenCalledWith(
      'docs/a.md',
      undefined,
    )
    expect((await choosing('rename')).askForName).toHaveBeenCalledExactlyOnceWith('docs/a.md')
    expect((await choosing('trash')).repository.trashFile).toHaveBeenCalledWith('docs/a.md')
  })

  it('does nothing when it is dismissed, or the file is gone', async () => {
    const kit = await choosing(null)
    vi.mocked(kit.repository.showFileMenu).mockRejectedValueOnce(new Error('no file'))
    await kit.intents.showFileMenu('docs/a.md')
    expect(kit.documents.openLocal).not.toHaveBeenCalled()
    expect(kit.askForName).not.toHaveBeenCalled()
    expect(kit.repository.trashFile).not.toHaveBeenCalled()
  })
})

describe('renaming files', () => {
  it('moves a file that is not open, leaving the open one alone', async () => {
    const { intents, repository, documents, openPath } = setup()
    await intents.openFolder()
    openPath.mockReturnValue('readme.md')
    expect(await intents.renameFile('docs/a.md', 'docs/b')).toBeNull()
    expect(repository.renameFile).toHaveBeenCalledExactlyOnceWith('docs/a.md', 'docs/b.md')
    expect(documents.renamed).toHaveBeenCalledExactlyOnceWith('docs/a.md', 'docs/b.md')
    expect(documents.whileMoving).not.toHaveBeenCalled()
  })

  it('goes on with the open file under its new name', async () => {
    const { intents, repository, documents, openPath } = setup()
    await intents.openFolder()
    openPath.mockReturnValue('readme.md')
    expect(await intents.renameFile('readme.md', 'intro.md')).toBeNull()
    expect(documents.whileMoving).toHaveBeenCalledExactlyOnceWith('intro.md', expect.anything())
    expect(repository.renameFile).toHaveBeenCalledExactlyOnceWith('readme.md', 'intro.md')
    expect(documents.renamed).toHaveBeenCalledExactlyOnceWith('readme.md', 'intro.md')
  })

  it('does nothing when the name stays the same', async () => {
    const { intents, repository, documents, openPath } = setup()
    await intents.openFolder()
    openPath.mockReturnValue('readme.md')
    expect(await intents.renameFile('readme.md', ' readme ')).toBeNull()
    expect(repository.renameFile).not.toHaveBeenCalled()
    expect(documents.whileMoving).not.toHaveBeenCalled()
  })

  it('explains why it could not', async () => {
    const { intents, repository, documents, openPath } = setup()
    expect(await intents.renameFile('a.md', 'b.md')).toBe('Open a folder first.')
    await intents.openFolder()
    expect(await intents.renameFile('readme.md', '../b.md')).toMatch('inside the project')
    vi.mocked(repository.renameFile).mockRejectedValue(new Error('b.md already exists'))
    expect(await intents.renameFile('readme.md', 'b.md')).toBe('b.md already exists')
    openPath.mockReturnValue('readme.md')
    expect(await intents.renameFile('readme.md', 'b.md')).toBe('b.md already exists')
    expect(documents.renamed).not.toHaveBeenCalled()
  })
})

describe('normalizeFileName', () => {
  it.each([
    ['notes', 'notes.md'],
    ['  a/b.markdown ', 'a/b.markdown'],
    ['/abs//path.md', 'abs/path.md'],
    ['a\\b', 'a/b.md'],
    ['./x', 'x.md'],
    ['img/logo.svg', 'img/logo.svg'],
    ['photo.png', 'photo.png.md'], // images can't be written by hand
    ['v1.2', 'v1.2.md'],
    ['data.json', 'data.json'],
    ['docker/Dockerfile', 'docker/Dockerfile'],
    ['Makefile', 'Makefile'],
    ['.env', '.env'],
    ['readme', 'readme.md'], // of a Markdown editor
    ['docs/CHANGELOG', 'docs/CHANGELOG.md'],
  ])('%j → %j', (input, expected) => {
    expect(normalizeFileName(input)).toBe(expected)
  })

  it.each([
    ['cat', 'photo.png', 'cat.png'],
    ['cat.jpg', 'photo.PNG', 'cat.jpg'],
    ['cat.md', 'photo.PNG', 'cat.md.PNG'], // a picture stays one
    ['flow', 'docs/a.mmd', 'flow.mmd'],
    ['flow.svg', 'docs/a.mmd', 'flow.svg'],
    ['LICENSE', 'license.txt', 'LICENSE'],
    ['build', 'v1.2/Makefile', 'build.txt'],
    ['prod', 'x/.env', 'prod.txt'],
  ])('%j for %s → %j', (input, original, expected) => {
    expect(normalizeFileName(input, original)).toBe(expected)
  })

  it.each(['', '   ', '../escape', 'a/../../b', '.'])('rejects %j', (input) => {
    expect(normalizeFileName(input)).toBeNull()
  })
})
