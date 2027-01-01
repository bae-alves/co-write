import { MAX_EXPORT_LENGTH, type ExportFormat } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Drawing } from '@/kit/diagrams'
import { renderMarkdown } from '@/kit/markdown'
import { PRESETS, themeCss, type Theme } from '@/kit/themes'
import { useDocument } from '@/features/document/model'
import { useProject, type Project } from '@/features/project/model'
import { createExportIntents, openDocument, type ExportDeps } from './intent'
import { useExport } from './model'

const [dark, light] = PRESETS as [Theme, Theme]
const DRAWING: Drawing = { url: 'data:image/svg+xml,x', width: 30, height: 20 }

function setup(markdown: string | null = '# Hi') {
  const pending: { task: () => void; ms: number }[] = []
  const open = { title: 'Notes.md', path: 'docs/a.md' as string | null, session: 1 }
  const deps = {
    model: useExport,
    repository: {
      write: vi.fn<(format: ExportFormat, html: string, title: string) => Promise<boolean>>(
        async () => true,
      ),
    },
    css: 'p{}',
    theme: vi.fn(() => dark),
    page: vi.fn(async () => (markdown === null ? null : renderMarkdown(markdown))),
    open: () => ({ ...open }),
    draw: vi.fn<ExportDeps['draw']>(async () => DRAWING),
    embed: vi.fn<ExportDeps['embed']>(async (path) => `data:image/png,${path}`),
    schedule: (task: () => void, ms: number) => {
      const entry = { task, ms }
      pending.push(entry)
      return () => void (pending.includes(entry) && pending.splice(pending.indexOf(entry), 1))
    },
  } satisfies ExportDeps
  const intents = createExportIntents(deps)
  const written = () => {
    const [format, html, title] = deps.repository.write.mock.lastCall!
    return { format, title, page: html }
  }
  return { ...deps, intents, open, pending, written }
}

const state = () => useExport.getState().state

beforeEach(() => useExport.setState(useExport.getInitialState(), true))

describe('exporting', () => {
  it('keeps the title of a shared document, which has no extension', async () => {
    const { intents, written, open } = setup('# Hi')
    Object.assign(open, { path: null, title: 'Release 2.0' })
    await intents.start('html')
    expect(written()).toMatchObject({ title: 'Release 2.0' })
  })

  it('hands over the open document as a page, named after it', async () => {
    const { intents, written, pending } = setup('# Hi')
    await intents.start('html')
    expect(written()).toMatchObject({ format: 'html', title: 'Notes' })
    expect(written().page).toContain('<title>Notes</title>')
    expect(written().page).toContain('<h1 id="hi">Hi</h1>')
    expect(state()).toEqual({ tag: 'told', notice: 'Exported as HTML', failed: false })
    expect(pending.map(({ ms }) => ms)).toEqual([8000])
    pending[0]!.task()
    expect(state()).toEqual({ tag: 'idle' })
  })

  it.each([
    ['html', 'the theme', dark, 'Exported as HTML'],
    ['pdf', 'paper', null, 'Exported as PDF'],
    ['print', 'paper', null, 'Sent to the printer'],
  ] as const)('%s: has diagrams drawn for %s', async (format, _for, theme, notice) => {
    const { intents, draw, written } = setup('```mermaid\nx\n```\n\n```mermaid\nx\n```')
    await intents.start(format)
    expect(draw).toHaveBeenCalledExactlyOnceWith('mermaid', 'x', theme)
    expect(written().page.split(DRAWING.url)).toHaveLength(3)
    expect(state()).toMatchObject({ notice })
  })

  it('looks on a screen like the app does, and on paper always the same', async () => {
    const { intents, theme, written } = setup()
    for (const shown of [dark, light]) {
      theme.mockReturnValue(shown)
      await intents.start('html')
      expect(written().page).toContain(`<style>p{}@media screen{${themeCss(shown)}}</style>`)
    }
    for (const format of ['pdf', 'print'] as const) {
      await intents.start(format)
      expect(written().page).toContain('<style>p{}</style>')
    }
  })

  it('brings the images of the folder along, by their path from the document', async () => {
    const { intents, embed, written } = setup(
      '![](img/a.png) ![](../b%20c.svg) ![](../../out.png) ![x](notes.md)',
    )
    await intents.start('html')
    expect(embed.mock.calls).toEqual([['docs/img/a.png'], ['b c.svg']])
    expect(written().page).toContain('src="data:image/png,docs/img/a.png"')
    expect(written().page).toContain('src="data:image/png,b c.svg"')
    expect(written().page).toContain('out.png')
  })

  it('goes on without an image that can’t be read', async () => {
    const { intents, embed, written } = setup('![Lost](a.png) ![](b.png)')
    embed.mockResolvedValueOnce(null)
    await intents.start('html')
    expect(written().page).toContain('<p>Lost <img src="data:image/png,docs/b.png"')
  })

  it('keeps the diagrams apart', async () => {
    const { intents, draw, written } = setup('```mermaid\nx\n```\n\n```mermaid\ny\n```')
    draw.mockImplementation(async (_kind, source) => ({ ...DRAWING, url: `data:${source}` }))
    await intents.start('html')
    expect(written().page).toMatch(/src="data:x".*src="data:y"/s)
  })

  it('has no images for a shared document', async () => {
    const { intents, embed, open, written } = setup('![A cat](a.png)')
    open.path = null
    await intents.start('html')
    expect(embed).not.toHaveBeenCalled()
    expect(written().page).toContain('A cat')
  })

  it('says that it is at it, and does one thing at a time', async () => {
    const { intents, draw, repository } = setup('```mermaid\nx\n```')
    let drawn: (drawing: Drawing | null) => void = () => {}
    draw.mockImplementationOnce(() => new Promise((resolve) => (drawn = resolve)))
    const first = intents.start('pdf')
    expect(state()).toEqual({ tag: 'working' })
    await intents.start('html')
    await vi.waitFor(() => expect(draw).toHaveBeenCalled())
    expect(repository.write).not.toHaveBeenCalled()
    drawn(null)
    await first
    expect(repository.write).toHaveBeenCalledOnce()
    expect(repository.write.mock.lastCall![1]).toContain('<pre><code>x</code></pre>')
  })

  it('says nothing if the user changes their mind', async () => {
    const { intents, repository, pending } = setup()
    repository.write.mockResolvedValueOnce(false)
    await intents.start('pdf')
    expect(state()).toEqual({ tag: 'idle' })
    expect(pending).toEqual([])
  })

  it('says why it failed, and can be tried again', async () => {
    const { intents, repository, pending } = setup()
    repository.write.mockRejectedValueOnce(
      new Error("Error invoking remote method 'document:export': Error: ENOSPC: no space left"),
    )
    await intents.start('pdf')
    expect(state()).toEqual({
      tag: 'told',
      notice: 'Not exported: ENOSPC: no space left',
      failed: true,
    })
    await intents.start('pdf')
    expect(state()).toMatchObject({ notice: 'Exported as PDF', failed: false })
    expect(pending).toHaveLength(1) // the new notice stays for its full time
  })

  it('only knows Markdown', async () => {
    const { intents, repository } = setup(null)
    await intents.start('html')
    expect(repository.write).not.toHaveBeenCalled()
    expect(state()).toMatchObject({
      notice: 'Not exported: Only Markdown and RTF documents can be exported',
      failed: true,
    })
  })

  it('stops before the images get too large to handle', async () => {
    const { intents, embed, repository } = setup('![](a.png) ![](b.png) ![](c.png)')
    embed.mockResolvedValue('x'.repeat(MAX_EXPORT_LENGTH / 2 + 1))
    await intents.start('html')
    expect(embed).toHaveBeenCalledTimes(2)
    expect(repository.write).not.toHaveBeenCalled()
    expect(state()).toMatchObject({ notice: 'Not exported: It is larger than 50 MB' })
  })

  it('refuses a page that is too large with everything in it', async () => {
    const { intents, embed, repository } = setup('![](a.png) ![](a.png)')
    embed.mockResolvedValue('x'.repeat(MAX_EXPORT_LENGTH / 2 + 1))
    await intents.start('html')
    expect(embed).toHaveBeenCalledOnce()
    expect(repository.write).not.toHaveBeenCalled()
    expect(state()).toMatchObject({ notice: 'Not exported: It is larger than 50 MB' })
  })

  it('stops if another document is opened meanwhile: its folder may be another one', async () => {
    const { intents, embed, open, repository } = setup('![](a.png)')
    embed.mockImplementationOnce(async () => {
      open.session = 2
      return 'data:from another folder'
    })
    await intents.start('html')
    expect(repository.write).not.toHaveBeenCalled()
    expect(state()).toMatchObject({ notice: 'Not exported: Another document was opened' })
  })
})

describe('what is open', () => {
  const ref = { kind: 'local', path: 'docs/a.md' } as const
  const folder: Project = {
    tag: 'open',
    name: 'x',
    tree: [],
    file: null,
    collapsed: [],
    error: null,
  }

  beforeEach(() => {
    useDocument.setState(useDocument.getInitialState(), true)
    useProject.setState(useProject.getInitialState(), true)
  })

  it('is a file, as long as its folder is', () => {
    const { go } = useDocument.getState()
    expect(openDocument()).toBeNull()
    useProject.getState().go({ tag: 'opening' })
    useProject.getState().go(folder)
    go({ tag: 'loading', ref, title: 'a.md' })
    expect(openDocument()).toBeNull()
    go({
      ...{ tag: 'local', session: 7, title: 'a.md', ref, kind: 'markdown' },
      ...{ dirty: false, saving: false, diskChanged: false, error: null },
    })
    expect(openDocument()).toEqual({ title: 'a.md', path: 'docs/a.md', session: 7 })
    // Main may have another folder by now, where the same path is another file.
    useProject.getState().go({ tag: 'opening' })
    expect(openDocument()).toBeNull()
  })

  it('or a shared document, which has no folder', () => {
    const { go } = useDocument.getState()
    const shared = { ref: { kind: 'remote', docId: 'x' }, title: 'Shared' } as const
    go({ tag: 'loading', ...shared })
    go({ tag: 'connecting', ...shared, kind: 'markdown', session: 3, role: 'viewer', peers: [] })
    expect(openDocument()).toEqual({ title: 'Shared', path: null, session: 3 })
  })
})
