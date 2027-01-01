import { EventEmitter } from 'node:events'
import { createHash, generateKeyPairSync, verify } from 'node:crypto'
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  MAX_EXPORT_LENGTH,
  IpcChannel,
  type FileNode,
  MAX_ASSET_BYTES,
  MAX_PDF_BYTES,
  type KeyInfo,
  type OAuthCode,
  type ProjectInfo,
  type SearchResults,
  type SignedLogin,
} from '@co-write/shared'
import type { IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isTrustedSender, registerIpc, UntrustedSenderError } from './ipc'
import { searchFiles, type SearchJob } from './search'
import { credentialsFile } from './storage'

const APP = 'app://co-write'
const FILE_URL = `${APP}/index.html`

describe('isTrustedSender', () => {
  it('trusts the bundled page in production', () => {
    expect(isTrustedSender(FILE_URL, true, APP)).toBe(true)
    expect(isTrustedSender(`${FILE_URL}#/x`, true, APP)).toBe(true)
  })

  it('rejects files, other origins and subframes', () => {
    expect(isTrustedSender('file:///tmp/evil.html', true, APP)).toBe(false)
    expect(isTrustedSender('app://evil/index.html', true, APP)).toBe(false)
    expect(isTrustedSender('https://evil.example/', true, APP)).toBe(false)
    expect(isTrustedSender(FILE_URL, false, APP)).toBe(false)
    expect(isTrustedSender(undefined, true, APP)).toBe(false)
    expect(isTrustedSender('not a url', true, APP)).toBe(false)
  })

  it('trusts only the dev server origin in development', () => {
    const dev = 'http://localhost:5173'
    expect(isTrustedSender('http://localhost:5173/', true, dev)).toBe(true)
    expect(isTrustedSender('http://localhost:5174/', true, dev)).toBe(false)
    expect(isTrustedSender(FILE_URL, true, dev)).toBe(false)
  })
})

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>

let base: string
let root: string
let handlers: Map<string, Handler>
let ipc: ReturnType<typeof registerIpc>
let server: string | null
let keyFilePick: string | null
let filePick: string | null
let savePick: string | null
let exportPick: string | null
let exportSuggestions: [format: string, suggestion: string][]
let paper: { made: string[]; answer: () => Promise<boolean> }
let saveSuggestions: string[]
let opened: string[]
let recent: string[]
let searches: { job: SearchJob; stopped: boolean }[]
let searchTakes: number
let menus: MenuItemConstructorOptions[][]
let menuChoice: string | null
let revealed: string[]
let copied: string[]
let trashed: string[]
let spelling: (readonly string[])[]
let remoteImages: boolean[]
let formatting: [senderId: number, on: boolean][]
let backgrounds: string[]
let themeReads: string[]

function fakeEvent(url = FILE_URL, mainFrame = true): IpcMainInvokeEvent {
  const frame = { url }
  const sender = {
    id: 1,
    mainFrame: mainFrame ? frame : { url },
    isDestroyed: () => false,
    send: () => {},
    once: () => {},
  }
  return { sender, senderFrame: frame } as unknown as IpcMainInvokeEvent
}

const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(fakeEvent(), ...args)

beforeEach(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'co-write-ipc-')))
  root = join(base, 'project')
  await mkdir(root)
  await writeFile(join(root, 'readme.md'), '# hi')
  await writeFile(join(base, 'outside.md'), 'secret')
  handlers = new Map()
  server = 'https://one.example'
  keyFilePick = null
  filePick = null
  savePick = null
  saveSuggestions = []
  exportPick = null
  exportSuggestions = []
  paper = { made: [], answer: async () => true }
  opened = []
  recent = []
  searches = []
  searchTakes = 0
  menus = []
  menuChoice = null
  revealed = []
  copied = []
  trashed = []
  spelling = []
  remoteImages = []
  formatting = []
  backgrounds = []
  themeReads = []
  ipc = registerIpc({
    ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
    windowFor: () => ({
      setBackgroundColor: (color: string) => void backgrounds.push(color),
    }),
    pickFolder: async () => root,
    pickFile: async () => filePick,
    pickSaveTarget: async (_window: unknown, suggestion: string) => {
      saveSuggestions.push(suggestion)
      return savePick
    },
    pickExportTarget: async (_window: unknown, format: string, suggestion: string) => {
      exportSuggestions.push([format, suggestion])
      return exportPick
    },
    paper: {
      pdf: async (html: string) => {
        paper.made.push(html)
        await paper.answer()
        return new TextEncoder().encode(`%PDF ${html}`)
      },
      print: async (html: string) => {
        paper.made.push(html)
        return paper.answer()
      },
    },
    pickKeyFile: async () => keyFilePick,
    // Plays the browser: the server would send it back to the desktop's port with a code.
    openExternal: async (url: string) => {
      opened.push(url)
      const port = new URL(url).searchParams.get('port')
      if (!port) return
      void fetch(`http://127.0.0.1:${port}/?code=one-time`)
    },
    popUp: async (_window: unknown, template: MenuItemConstructorOptions[]) => {
      menus.push(template)
      const item = template.find(({ label }) => label !== undefined && label === menuChoice)
      ;(item?.click as unknown as (() => void) | undefined)?.()
    },
    revealFile: (path: string) => void revealed.push(path),
    copyText: (text: string) => void copied.push(text),
    recent: {
      add: async (path: string) => void recent.push(path),
      list: async () => [{ id: '0123456789abcdef', name: 'project', path: '~/project' }],
      find: async (id: string) => (id === '0123456789abcdef' ? root : null),
    },
    themes: {
      list: async () => [{ id: '0123456789abcdef', name: 'Rose' }],
      read: async (id: string) => {
        themeReads.push(id)
        return '{}'
      },
    },
    // Plays the worker: the same code, but in this thread.
    startSearch: (job: SearchJob) => {
      const worker = new EventEmitter()
      const search = { job, stopped: false }
      searches.push(search)
      setTimeout(() => {
        if (search.stopped) return
        for (const found of searchFiles(job)) worker.emit('message', found)
        worker.emit('exit', 0)
      }, searchTakes)
      return Object.assign(worker, { terminate: async () => (search.stopped = true) })
    },
    trashItem: async (path: string) => {
      trashed.push(path)
      await rm(path)
    },
    setSpellcheckLanguages: (languages: readonly string[]) => void spelling.push(languages),
    setFormatting: (sender: { id: number }, on: boolean) => void formatting.push([sender.id, on]),
    appOrigin: APP,
    userDataDir: join(base, 'user-data'),
    cipher: {
      available: true,
      encrypt: (plain: string) => new TextEncoder().encode([...plain].reverse().join('')),
      decrypt: (bytes: Uint8Array) => [...new TextDecoder().decode(bytes)].reverse().join(''),
    },
    server: {
      current: () => server,
      change: async (url: string | null) => void (server = url),
    },
    remoteImages: {
      current: () => remoteImages.at(-1) ?? false,
      change: async (allowed: boolean) => void remoteImages.push(allowed),
    },
  } as never)
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('registerIpc', () => {
  it('refuses calls from untrusted frames before doing anything', async () => {
    const handler = handlers.get(IpcChannel.openProject)!
    await expect(handler(fakeEvent('https://evil.example/'))).rejects.toBeInstanceOf(
      UntrustedSenderError,
    )
    await expect(handler(fakeEvent(FILE_URL, false))).rejects.toBeInstanceOf(UntrustedSenderError)
  })

  it('refuses file access before a project is opened', async () => {
    await expect(call(IpcChannel.readFile, 'readme.md')).rejects.toThrow('No project is open')
  })

  it('opens a project and lists its Markdown files', async () => {
    const project = await call(IpcChannel.openProject)
    expect(project).toEqual({
      name: 'project',
      tree: [{ name: 'readme.md', path: 'readme.md', kind: 'file' }],
    })
  })

  it('reads and saves files inside the project', async () => {
    await call(IpcChannel.openProject)
    expect(await call(IpcChannel.readFile, 'readme.md')).toBe('# hi')
    await call(IpcChannel.saveFile, 'readme.md', '# changed', null)
    expect(await readFile(join(root, 'readme.md'), 'utf8')).toBe('# changed')
  })

  it('saves over what the page has seen, and nothing else, if it says what that is', async () => {
    const file = join(root, 'readme.md')
    const save = (content: string, base: string | null) =>
      call(IpcChannel.saveFile, 'readme.md', content, base)
    await call(IpcChannel.openProject)
    expect(await save('# one', '# hi')).toBe(true)
    expect(await save('# two', '# hi')).toBe(false)
    expect(await readFile(file, 'utf8')).toBe('# one')
    expect(await save('# two', null)).toBe(true)
    await rm(file)
    expect(await save('# three', '# two')).toBe(false) // nor does it bring a file back
    expect(await call(IpcChannel.listProject)).toMatchObject({ tree: [] })
    expect(await save('# three', null)).toBe(true)
    expect(await readFile(file, 'utf8')).toBe('# three')
  })

  describe('exporting', () => {
    const page = '<!doctype html><p>Olá</p>'
    const inBase = async () => (await readdir(base)).sort()

    it('writes the page where the user says, starting in the open folder', async () => {
      await call(IpcChannel.openProject)
      exportPick = join(base, 'Notes.html')
      expect(await call(IpcChannel.exportDocument, 'html', page, 'Notes')).toBe(true)
      expect(exportSuggestions).toEqual([['html', join(root, 'Notes.html')]])
      expect(await readFile(exportPick, 'utf8')).toBe(page)
      expect(paper.made).toEqual([])
    })

    it('makes a PDF of it once there is a place for it', async () => {
      expect(await call(IpcChannel.exportDocument, 'pdf', page, 'a/b')).toBe(false)
      expect(paper.made).toEqual([])
      exportPick = join(base, 'b.pdf')
      expect(await call(IpcChannel.exportDocument, 'pdf', page, 'a/b')).toBe(true)
      expect(exportSuggestions.at(-1)).toEqual(['pdf', 'a-b.pdf']) // no folder is open
      expect(await readFile(exportPick, 'utf8')).toBe(`%PDF ${page}`)
    })

    it('prints without asking for a place', async () => {
      expect(await call(IpcChannel.exportDocument, 'print', page, 'x')).toBe(true)
      paper.answer = async () => false
      expect(await call(IpcChannel.exportDocument, 'print', page, 'x')).toBe(false)
      expect(paper.made).toEqual([page, page])
      expect(exportSuggestions).toEqual([])
    })

    it('writes nothing if the page can’t be made', async () => {
      const before = await inBase()
      exportPick = join(base, 'b.pdf')
      paper.answer = async () => Promise.reject(new Error('no paper'))
      await expect(call(IpcChannel.exportDocument, 'pdf', page, 'x')).rejects.toThrow('no paper')
      expect(await inBase()).toEqual(before)
    })

    it('goes on when the app quits', async () => {
      exportPick = join(base, 'b.pdf')
      let made = () => {}
      paper.answer = () => new Promise((resolve) => (made = () => resolve(true)))
      const exporting = call(IpcChannel.exportDocument, 'pdf', page, 'x')
      await vi.waitFor(() => expect(paper.made).toHaveLength(1))
      const pending = ipc.pendingWrites()
      expect(pending).not.toBeNull()
      made()
      await pending
      expect(await readFile(exportPick, 'utf8')).toContain('%PDF')
      await exporting
    })

    it('refuses other formats, and what is no page', async () => {
      exportPick = join(base, 'x.exe')
      await expect(call(IpcChannel.exportDocument, 'exe', page, 'x')).rejects.toThrow()
      await expect(call(IpcChannel.exportDocument, 'html', { page }, 'x')).rejects.toThrow()
      await expect(call(IpcChannel.exportDocument, 'html', page, null)).rejects.toThrow()
      const huge = 'x'.repeat(MAX_EXPORT_LENGTH + 1)
      await expect(call(IpcChannel.exportDocument, 'html', huge, 'x')).rejects.toThrow()
      expect(exportSuggestions).toEqual([])
    })
  })

  it('checks spelling in the languages chosen, and only in bundled ones', async () => {
    await call(IpcChannel.setSpellcheckLanguages, ['pt-BR', 'en-US'])
    await expect(call(IpcChannel.setSpellcheckLanguages, ['xx-XX'])).rejects.toThrow()
    await expect(call(IpcChannel.setSpellcheckLanguages, 'en-US')).rejects.toThrow()
    expect(spelling).toEqual([['pt-BR', 'en-US']])
  })

  describe('themes of VS Code', () => {
    it('are listed, and given by id', async () => {
      const id = '0123456789abcdef'
      expect(await call(IpcChannel.listInstalledThemes)).toEqual([{ id, name: 'Rose' }])
      expect(await call(IpcChannel.readInstalledTheme, id)).toBe('{}')
      expect(themeReads).toEqual([id])
    })

    it.each([
      '../../etc/passwd',
      '/etc/passwd',
      '0123456789abcde',
      '0123456789abcdef0',
      '0123456789ABCDEF',
      '',
      7,
      null,
      { id: '0123456789abcdef' },
      ['0123456789abcdef'],
    ])('are not looked for by %j', async (id) => {
      await expect(call(IpcChannel.readInstalledTheme, id)).rejects.toThrow()
      expect(themeReads).toEqual([])
    })

    it('are only for the page of the app', async () => {
      const strangers = [fakeEvent('https://evil.example/'), fakeEvent(FILE_URL, false)]
      for (const event of strangers) {
        for (const [channel, ...args] of [
          [IpcChannel.listInstalledThemes],
          [IpcChannel.readInstalledTheme, '0123456789abcdef'],
          [IpcChannel.setBackground, '#ffffff'],
        ] as const) {
          await expect(handlers.get(channel)!(event, ...args)).rejects.toBeInstanceOf(
            UntrustedSenderError,
          )
        }
      }
      expect([...themeReads, ...backgrounds]).toEqual([])
    })
  })

  it('gives the window the background of the page, if it is a color', async () => {
    await call(IpcChannel.setBackground, '#1d0f14')
    for (const bad of ['red', '#fff', '#11223344', '#1d0f14;}', 'url(x)', '', 7, null]) {
      await expect(call(IpcChannel.setBackground, bad)).rejects.toThrow()
    }
    expect(backgrounds).toEqual(['#1d0f14'])
  })

  it('learns whether the open document can be formatted', async () => {
    await call(IpcChannel.setFormatting, true)
    await call(IpcChannel.setFormatting, false)
    await expect(call(IpcChannel.setFormatting, 'yes')).rejects.toThrow()
    await expect(call(IpcChannel.setFormatting)).rejects.toThrow()
    expect(formatting).toEqual([
      [1, true],
      [1, false],
    ])
  })

  it('changes whether remote images load only when that is news, as it reloads the windows', async () => {
    await call(IpcChannel.setRemoteImages, false)
    expect(remoteImages).toEqual([])
    await call(IpcChannel.setRemoteImages, true)
    await call(IpcChannel.setRemoteImages, true)
    expect(remoteImages).toEqual([true])
    await call(IpcChannel.setRemoteImages, false)
    expect(remoteImages).toEqual([true, false])
    await expect(call(IpcChannel.setRemoteImages, 'true')).rejects.toThrow()
    await expect(call(IpcChannel.setRemoteImages)).rejects.toThrow()
    expect(remoteImages).toHaveLength(2)
  })

  it('opens web and mail addresses in the system, and nothing else', async () => {
    await call(IpcChannel.openExternal, 'mailto:ana@example.org')
    expect(opened).toEqual(['mailto:ana@example.org'])
    await expect(call(IpcChannel.openExternal, 'file:///etc/passwd')).rejects.toThrow()
    await expect(call(IpcChannel.openExternal, 'javascript:alert(1)')).rejects.toThrow()
    expect(opened).toHaveLength(1)
  })

  it('rejects malformed payloads', async () => {
    await call(IpcChannel.openProject)
    await expect(call(IpcChannel.readFile, 42)).rejects.toThrow()
    await expect(call(IpcChannel.readFile)).rejects.toThrow()
    await expect(
      call(IpcChannel.saveFile, 'readme.md', { toString: () => 'x' }, null),
    ).rejects.toThrow()
    await expect(call(IpcChannel.readFile, 'readme.md', 'extra')).rejects.toThrow()
  })

  it('rejects paths that escape the project', async () => {
    await call(IpcChannel.openProject)
    await expect(call(IpcChannel.readFile, '../outside.md')).rejects.toThrow('outside the project')
    await expect(call(IpcChannel.saveFile, '../outside.md', 'pwned', null)).rejects.toThrow()
    expect(await readFile(join(base, 'outside.md'), 'utf8')).toBe('secret')
  })

  it('only writes documents', async () => {
    await call(IpcChannel.openProject)
    await expect(call(IpcChannel.saveFile, 'run.bin', 'rm -rf /', null)).rejects.toThrow(
      'Not a document',
    )
    await expect(call(IpcChannel.createFile, 'run.bin')).rejects.toThrow('Not a document')
  })

  it('creates new files once', async () => {
    await call(IpcChannel.openProject)
    await call(IpcChannel.createFile, 'notes/new.md')
    expect(await readFile(join(root, 'notes', 'new.md'), 'utf8')).toBe('')
    await expect(call(IpcChannel.createFile, 'notes/new.md')).rejects.toThrow()
  })

  it('reads only text it can write back as it was', async () => {
    await call(IpcChannel.openProject)
    await writeFile(join(root, 'old.csv'), Buffer.from('caf\xe9;1', 'latin1'))
    await expect(call(IpcChannel.readFile, 'old.csv')).rejects.toThrow('old.csv is not UTF-8 text')
    const text = '\ufeffcafé \ufffd\r\n'
    await writeFile(join(root, 'new.csv'), text)
    expect(await call(IpcChannel.readFile, 'new.csv')).toBe(text)
  })

  it('lists and writes text files of all kinds, also without an extension', async () => {
    for (const name of ['data.json', 'Makefile', 'run.sh']) await writeFile(join(root, name), '')
    const { tree } = (await call(IpcChannel.openProject)) as ProjectInfo
    expect(tree.map(({ name }) => name)).toEqual(['data.json', 'Makefile', 'readme.md', 'run.sh'])
    await call(IpcChannel.saveFile, 'Makefile', 'all:', null)
    expect(await readFile(join(root, 'Makefile'), 'utf8')).toBe('all:')
    await call(IpcChannel.renameFile, 'run.sh', 'LICENSE')
    expect(await readdir(root)).toContain('LICENSE')
  })

  it('keeps a script executable when it is saved', async () => {
    await call(IpcChannel.openProject)
    await writeFile(join(root, 'run.sh'), 'ls')
    await chmod(join(root, 'run.sh'), 0o751)
    expect(await call(IpcChannel.saveFile, 'run.sh', 'ls -l', 'ls')).toBe(true)
    expect(await readFile(join(root, 'run.sh'), 'utf8')).toBe('ls -l')
    expect((await stat(join(root, 'run.sh'))).mode & 0o777).toBe(0o751)
    await call(IpcChannel.saveFile, 'new.sh', '', null)
    expect((await stat(join(root, 'new.sh'))).mode & 0o111).toBe(0)
  })

  it('moves documents inside the project to the trash, nothing else', async () => {
    await call(IpcChannel.openProject)
    await mkdir(join(root, 'folder.md'))
    await writeFile(join(root, 'run.bin'), '')
    await writeFile(join(root, 'notes.zip'), 'not markdown')
    await symlink(join(root, 'notes.zip'), join(root, 'link.md'))
    await expect(call(IpcChannel.trashFile, '../outside.md')).rejects.toThrow('outside the project')
    await expect(call(IpcChannel.trashFile, 'run.bin')).rejects.toThrow('Not a document')
    await expect(call(IpcChannel.trashFile, 'folder.md')).rejects.toThrow('Not a file')
    await expect(call(IpcChannel.trashFile, 'link.md')).rejects.toThrow('Not a file in the project')
    expect(trashed).toEqual([])

    await call(IpcChannel.trashFile, 'readme.md')
    expect(trashed).toEqual([join(root, 'readme.md')])
    await expect(stat(join(root, 'readme.md'))).rejects.toThrow()
  })

  it('SVG files are listed, written, created and deleted like Markdown, images not written as text', async () => {
    await writeFile(join(root, 'logo.svg'), '<svg/>')
    await writeFile(join(root, 'secret.zip'), 'secret')
    const { tree } = (await call(IpcChannel.openProject)) as ProjectInfo
    await mkdir(join(root, 'photos'))
    await writeFile(join(root, 'photos/a.PNG'), 'x')
    const names = (nodes: readonly FileNode[]): string[] =>
      nodes.flatMap(({ name, children }) => [name, ...names(children ?? [])])
    expect(names(tree)).toEqual(['logo.svg', 'readme.md'])
    const later = (await call(IpcChannel.listProject)) as ProjectInfo
    expect(names(later.tree)).toEqual(['photos', 'a.PNG', 'logo.svg', 'readme.md'])
    await call(IpcChannel.trashFile, 'photos/a.PNG')
    expect(trashed).toEqual([join(root, 'photos/a.PNG')])
    await call(IpcChannel.saveFile, 'logo.svg', '<svg></svg>', null)
    expect(await readFile(join(root, 'logo.svg'), 'utf8')).toBe('<svg></svg>')
    await call(IpcChannel.createFile, 'img/new.svg')
    expect(await readFile(join(root, 'img/new.svg'), 'utf8')).toBe('')
    await call(IpcChannel.trashFile, 'logo.svg')
    expect(trashed).toContain(join(root, 'logo.svg'))
    for (const path of ['secret.zip', 'photo.png']) {
      await expect(call(IpcChannel.saveFile, path, 'x', null)).rejects.toThrow()
      await expect(call(IpcChannel.createFile, path)).rejects.toThrow()
    }
    await expect(call(IpcChannel.trashFile, 'secret.zip')).rejects.toThrow()
    expect(await readFile(join(root, 'secret.zip'), 'utf8')).toBe('secret')
  })

  describe('image files', () => {
    const png = new Uint8Array([137, 80, 78, 71])
    beforeEach(async () => {
      await mkdir(join(root, 'img'))
      await writeFile(join(root, 'img/a.png'), png)
      await writeFile(join(base, 'outside.png'), png)
    })

    it('are read as bytes, inside the project only', async () => {
      await expect(call(IpcChannel.readAsset, 'img/a.png')).rejects.toThrow('No project is open')
      await call(IpcChannel.openProject)
      expect(new Uint8Array((await call(IpcChannel.readAsset, 'img/a.png')) as Buffer)).toEqual(png)
      await expect(call(IpcChannel.readAsset, '../outside.png')).rejects.toThrow('outside')
      await expect(call(IpcChannel.readAsset, 'img/none.png')).rejects.toThrow(
        /^There is no file img\/none\.png$/,
      )
    })

    it('are the only files read that way', async () => {
      await call(IpcChannel.openProject)
      await writeFile(join(root, 'secret.zip'), 'secret')
      await symlink(join(root, 'secret.zip'), join(root, 'img/link.png'))
      await symlink(join(base, 'outside.png'), join(root, 'img/out.png'))
      await mkdir(join(root, 'folder.png'))
      for (const path of ['readme.md', 'secret.zip', 'img/link.png', 'img/out.png', 'folder.png']) {
        await expect(call(IpcChannel.readAsset, path)).rejects.toThrow()
      }
    })

    it('are not the only ones: PDFs are, too, up to 100 MB', async () => {
      await call(IpcChannel.openProject)
      await writeFile(join(root, 'paper.pdf'), '%PDF')
      expect(await call(IpcChannel.readAsset, 'paper.pdf')).toEqual(Buffer.from('%PDF'))
      await truncate(join(root, 'paper.pdf'), MAX_ASSET_BYTES + 1)
      expect(await call(IpcChannel.readAsset, 'paper.pdf')).toHaveLength(MAX_ASSET_BYTES + 1)
      await truncate(join(root, 'paper.pdf'), MAX_PDF_BYTES + 1)
      await expect(call(IpcChannel.readAsset, 'paper.pdf')).rejects.toThrow('too large')
    })

    it('are refused beyond 20 MB', async () => {
      await call(IpcChannel.openProject)
      await writeFile(join(root, 'big.png'), '')
      await truncate(join(root, 'big.png'), MAX_ASSET_BYTES + 1)
      await expect(call(IpcChannel.readAsset, 'big.png')).rejects.toThrow('too large')
    })

    it('are written into new folders, never over a file that is there', async () => {
      await call(IpcChannel.openProject)
      await call(IpcChannel.writeAsset, 'docs/assets/new.png', png)
      expect(new Uint8Array(await readFile(join(root, 'docs/assets/new.png')))).toEqual(png)
      await expect(
        call(IpcChannel.writeAsset, 'docs/assets/new.png', new Uint8Array([1])),
      ).rejects.toThrow()
      expect(new Uint8Array(await readFile(join(root, 'docs/assets/new.png')))).toEqual(png)
    })

    it('are the only files written that way, inside the project', async () => {
      await call(IpcChannel.openProject)
      await symlink(base, join(root, 'escape'))
      for (const path of ['new.md', 'new.sh', '../new.png', 'escape/new.png']) {
        await expect(call(IpcChannel.writeAsset, path, png)).rejects.toThrow()
      }
      await expect(call(IpcChannel.writeAsset, 'new.png', 'text')).rejects.toThrow()
      expect((await readdir(root)).sort()).toEqual(['escape', 'img', 'readme.md'])
      expect(await readdir(base)).not.toContain('new.png')
    })

    it('file mode: can be read for the open document, but not written', async () => {
      ipc.openLaunchTarget(fakeEvent().sender, { root, file: 'readme.md' })
      expect(await call(IpcChannel.readAsset, 'img/a.png')).toBeTruthy()
      await expect(call(IpcChannel.readAsset, '../outside.png')).rejects.toThrow()
      await expect(call(IpcChannel.writeAsset, 'new.png', png)).rejects.toThrow('folder')
      await expect(call(IpcChannel.writeAsset, 'new/x.png', png)).rejects.toThrow('folder')
      expect((await readdir(root)).sort()).toEqual(['img', 'readme.md'])
    })
  })

  it('file mode: only the launched file is reachable until its folder is opened', async () => {
    await writeFile(join(root, 'other.md'), 'other')
    ipc.openLaunchTarget(fakeEvent().sender, { root, file: 'readme.md' })
    expect(await call(IpcChannel.listProject)).toEqual({
      name: 'project',
      tree: [{ name: 'readme.md', path: 'readme.md', kind: 'file' }],
      file: 'readme.md',
    })
    expect(await call(IpcChannel.readFile, 'readme.md')).toBe('# hi')
    await expect(call(IpcChannel.readFile, 'other.md')).rejects.toThrow('Only readme.md is open')
    await expect(call(IpcChannel.saveFile, 'other.md', 'x', null)).rejects.toThrow('Only readme.md')
    await expect(call(IpcChannel.createFile, 'new.md')).rejects.toThrow('Only readme.md')
    await expect(call(IpcChannel.trashFile, 'other.md')).rejects.toThrow('Only readme.md')
    const otherState = { kind: 'local', path: 'other.md' }
    await expect(call(IpcChannel.loadDocState, otherState)).rejects.toThrow('Only readme.md')
    expect(await readFile(join(root, 'other.md'), 'utf8')).toBe('other')

    const folder = await call(IpcChannel.openFileFolder)
    expect(folder).toEqual({
      name: 'project',
      tree: [
        { name: 'other.md', path: 'other.md', kind: 'file' },
        { name: 'readme.md', path: 'readme.md', kind: 'file' },
      ],
    })
    expect(await call(IpcChannel.readFile, 'other.md')).toBe('other')
  })

  describe('recent folders', () => {
    it('are those opened as a folder, however that was', async () => {
      const { sender } = fakeEvent()
      ipc.openLaunchTarget(sender, { root: base, file: 'outside.md' })
      expect(recent).toEqual([])
      await call(IpcChannel.openFileFolder)
      await call(IpcChannel.openProject)
      ipc.openLaunchTarget(sender, { root, file: null })
      await call(IpcChannel.openRecent, '0123456789abcdef')
      expect(recent).toEqual([base, root, root, root])
    })

    it('are listed for the page, and opened by id', async () => {
      expect(await call(IpcChannel.recentFolders)).toEqual([
        { id: '0123456789abcdef', name: 'project', path: '~/project' },
      ])
      expect(await call(IpcChannel.openRecent, '0123456789abcdef')).toEqual({
        name: 'project',
        tree: [{ name: 'readme.md', path: 'readme.md', kind: 'file' }],
      })
      expect(await call(IpcChannel.readFile, 'readme.md')).toBe('# hi')
    })

    it('are the only ones opened that way', async () => {
      await expect(call(IpcChannel.openRecent, 'fedcba9876543210')).rejects.toThrow('no longer')
      for (const id of [base, '', '../..', 'g123456789abcdef', 1, null]) {
        await expect(call(IpcChannel.openRecent, id)).rejects.toThrow()
      }
      await expect(call(IpcChannel.readFile, 'readme.md')).rejects.toThrow('No project')
    })
  })

  describe('searching', () => {
    const query = { text: 'hi', regex: false, caseSensitive: false, wholeWord: false }
    const search = (change = {}, open: unknown = []) =>
      call(IpcChannel.searchProject, { ...query, ...change }, open) as Promise<SearchResults>

    it('goes through the documents of the folder, not its images or hidden files', async () => {
      await mkdir(join(root, 'docs'))
      await writeFile(join(root, 'docs/flow.mmd'), '%% hi')
      await writeFile(join(root, 'logo.svg'), '<svg><!-- hi --></svg>')
      await writeFile(join(root, 'photo.png'), 'hi')
      await writeFile(join(root, '.hidden.md'), 'hi')
      await symlink(join(base, 'outside.md'), join(root, 'link.md'))
      await call(IpcChannel.openProject)
      const { files, truncated } = await search()
      expect(files.map(({ path }) => path)).toEqual(['docs/flow.mmd', 'logo.svg', 'readme.md'])
      expect(files[2]!.matches).toEqual([
        { line: 1, col: 3, length: 2, before: '# ', match: 'hi', after: '' },
      ])
      expect(truncated).toBe(false)
      expect(await search({ text: 'secret' })).toEqual({ files: [], truncated: false })
    })

    it('takes the text of the open document as it is on screen', async () => {
      await call(IpcChannel.openProject)
      const found = await search({ text: 'typed' }, [{ path: 'readme.md', content: 'just typed' }])
      expect(found.files).toMatchObject([{ path: 'readme.md', matches: [{ col: 6 }] }])
    })

    it('file mode: looks at that file only', async () => {
      await writeFile(join(root, 'other.md'), 'hi')
      ipc.openLaunchTarget(fakeEvent().sender, { root, file: 'readme.md' })
      expect((await search()).files.map(({ path }) => path)).toEqual(['readme.md'])
    })

    it('needs a project and a sound query, before any work', async () => {
      await expect(search()).rejects.toThrow('No project is open')
      await call(IpcChannel.openProject)
      await expect(search({ text: '' })).rejects.toThrow()
      await expect(search({ text: '(', regex: true })).rejects.toThrow('Unterminated group')
      await expect(search({}, [{ path: '', content: '' }])).rejects.toThrow()
      expect(searches).toEqual([])
    })

    it('stops the last search of a window when it starts another', async () => {
      await call(IpcChannel.openProject)
      searchTakes = 50
      const first = search()
      while (searches.length === 0) await new Promise((resolve) => setTimeout(resolve, 1))
      const second = search({ text: 'read' })
      expect(await first).toEqual({ files: [], truncated: true })
      expect((await second).files).toEqual([])
      expect(searches.map(({ stopped }) => stopped)).toEqual([true, false])
      // However many there are.
      const three = [search(), search(), search()]
      for (const stopped of three.slice(0, 2)) expect(await stopped).toMatchObject({ files: [] })
      const last = search({ text: 'read' })
      expect(await three[2]).toEqual({ files: [], truncated: true })
      await last
      // Also one that is still listing the files.
      const before = searches.length
      const [third, fourth] = [search(), search()]
      expect(await third).toEqual({ files: [], truncated: true })
      expect((await fourth).files).toHaveLength(1)
      expect(searches).toHaveLength(before + 1)
    })
  })

  describe('the menu of a file', () => {
    const choose = (label: string | null, path = 'docs/a.md') => {
      menuChoice = label
      return call(IpcChannel.showFileMenu, path)
    }

    beforeEach(async () => {
      await mkdir(join(root, 'docs'))
      await writeFile(join(root, 'docs/a.md'), 'a')
    })

    it('answers with what the page has to do, or nothing', async () => {
      await call(IpcChannel.openProject)
      expect(await choose('Rename…')).toBe('rename')
      expect(await choose('Move to Trash')).toBe('trash')
      expect(await choose(null)).toBeNull()
      expect(await readFile(join(root, 'docs/a.md'), 'utf8')).toBe('a')
    })

    it('reveals the file and copies its paths by itself', async () => {
      await call(IpcChannel.openProject)
      expect(await choose('Reveal in File Manager')).toBeNull()
      expect(revealed).toEqual([join(root, 'docs/a.md')])
      await choose('Copy Path')
      await choose('Copy Relative Path')
      expect(copied).toEqual([join(root, 'docs/a.md'), 'docs/a.md'])
    })

    it('is only for files of the project', async () => {
      await symlink(join(base, 'outside.md'), join(root, 'link.md'))
      await expect(choose('Copy Path')).rejects.toThrow('No project')
      await call(IpcChannel.openProject)
      for (const path of ['../outside.md', 'link.md', 'docs', 'missing.md', '']) {
        await expect(choose('Copy Path', path), path).rejects.toThrow()
      }
      expect(menus).toEqual([])
      expect(copied).toEqual([])
    })

    it('file mode: is only for that file, and does not offer to change it', async () => {
      ipc.openLaunchTarget(fakeEvent().sender, { root, file: 'readme.md' })
      await expect(choose('Copy Path')).rejects.toThrow('Only readme.md')
      expect(await choose('Open', 'readme.md')).toBe('open')
      expect(menus[0]!.map(({ label }) => label)).not.toContain('Move to Trash')
    })
  })

  describe('renaming', () => {
    const draft = (path: string) => ({ kind: 'local', path })

    it('moves a document or image within the folder, making the folders it goes to', async () => {
      await writeFile(join(root, 'pic.png'), 'png')
      await call(IpcChannel.openProject)
      await call(IpcChannel.renameFile, 'readme.md', 'docs/new/intro.md')
      await call(IpcChannel.renameFile, 'pic.png', 'docs/pic.jpg')
      expect(await readFile(join(root, 'docs/new/intro.md'), 'utf8')).toBe('# hi')
      expect((await readdir(root)).sort()).toEqual(['docs'])
      expect((await readdir(join(root, 'docs'))).sort()).toEqual(['new', 'pic.jpg'])
    })

    it('never replaces a file', async () => {
      await writeFile(join(root, 'other.md'), 'other')
      await call(IpcChannel.openProject)
      await expect(call(IpcChannel.renameFile, 'readme.md', 'other.md')).rejects.toThrow(
        'other.md already exists',
      )
      expect(await readFile(join(root, 'other.md'), 'utf8')).toBe('other')
      expect(await readFile(join(root, 'readme.md'), 'utf8')).toBe('# hi')
    })

    it('takes the draft along, and not one a file of that name once had', async () => {
      await writeFile(join(root, 'other.md'), 'other')
      await call(IpcChannel.openProject)
      await call(IpcChannel.storeDocState, draft('readme.md'), new Uint8Array([1]))
      await call(IpcChannel.storeDocState, draft('new.md'), new Uint8Array([2]))
      await call(IpcChannel.renameFile, 'readme.md', 'new.md')
      expect(await call(IpcChannel.loadDocState, draft('new.md'))).toEqual(new Uint8Array([1]))
      expect(await call(IpcChannel.loadDocState, draft('readme.md'))).toBeNull()
      await call(IpcChannel.trashFile, 'new.md')
      await call(IpcChannel.renameFile, 'other.md', 'new.md')
      expect(await call(IpcChannel.loadDocState, draft('new.md'))).toBeNull()
    })

    it('leaves the draft of a file alone that is in the way', async () => {
      await writeFile(join(root, 'other.md'), 'other')
      await call(IpcChannel.openProject)
      await call(IpcChannel.storeDocState, draft('readme.md'), new Uint8Array([1]))
      await call(IpcChannel.storeDocState, draft('other.md'), new Uint8Array([2]))
      await expect(call(IpcChannel.renameFile, 'readme.md', 'other.md')).rejects.toThrow()
      expect(await call(IpcChannel.loadDocState, draft('other.md'))).toEqual(new Uint8Array([2]))
      expect(await call(IpcChannel.loadDocState, draft('readme.md'))).toEqual(new Uint8Array([1]))
    })

    it('keeps text text and pictures pictures', async () => {
      await writeFile(join(root, 'pic.png'), 'png')
      await writeFile(join(root, 'run.bin'), 'sh')
      await call(IpcChannel.openProject)
      for (const [from, to] of [
        ['readme.md', 'readme.png'],
        ['readme.md', 'other'],
        ['readme.md', 'readme.bin'],
        ['pic.png', 'pic.svg'],
        ['pic.png', 'pic.pdf'],
        ['readme.md', 'readme.pdf'],
        ['pic.png', 'pic.txt'],
        ['run.bin', 'run.md'],
      ]) {
        await expect(call(IpcChannel.renameFile, from, to), `${from} → ${to}`).rejects.toThrow()
      }
      await call(IpcChannel.renameFile, 'readme.md', 'readme.svg')
      expect((await readdir(root)).sort()).toEqual(['pic.png', 'readme.svg', 'run.bin'])
    })

    it('stays inside the folder, and leaves links and folders alone', async () => {
      await mkdir(join(root, 'dir.md'))
      await mkdir(join(base, 'elsewhere'))
      await symlink(join(base, 'elsewhere'), join(root, 'link'))
      await symlink(join(root, 'readme.md'), join(root, 'alias.md'))
      await call(IpcChannel.openProject)
      for (const [from, to] of [
        ['readme.md', '../out.md'],
        ['readme.md', 'link/out.md'],
        ['../outside.md', 'in.md'],
        ['alias.md', 'b.md'],
        ['dir.md', 'dir2.md'],
        ['missing.md', 'b.md'],
      ]) {
        await expect(call(IpcChannel.renameFile, from, to), `${from} → ${to}`).rejects.toThrow()
      }
      expect((await readdir(root)).sort()).toEqual(['alias.md', 'dir.md', 'link', 'readme.md'])
      expect(await readdir(join(base, 'elsewhere'))).toEqual([])
      expect(await readFile(join(base, 'outside.md'), 'utf8')).toBe('secret')
    })

    it('needs the folder to be open, not just the file', async () => {
      await expect(call(IpcChannel.renameFile, 'readme.md', 'a.md')).rejects.toThrow('No project')
      ipc.openLaunchTarget(fakeEvent().sender, { root, file: 'readme.md' })
      await expect(call(IpcChannel.renameFile, 'readme.md', 'a.md')).rejects.toThrow(
        'Open the folder',
      )
      await expect(call(IpcChannel.renameFile, 'readme.md')).rejects.toThrow()
    })
  })

  describe('Open File…', () => {
    it('opens the picked file on its own, wherever it is', async () => {
      await call(IpcChannel.openProject)
      filePick = join(base, 'outside.md')
      expect(await call(IpcChannel.openFile)).toEqual({
        path: 'outside.md',
        project: {
          name: basename(base),
          tree: [{ name: 'outside.md', path: 'outside.md', kind: 'file' }],
          file: 'outside.md',
        },
      })
      expect(await call(IpcChannel.readFile, 'outside.md')).toBe('secret')
      await expect(call(IpcChannel.readFile, 'project/readme.md')).rejects.toThrow('Only outside')
    })

    it('keeps the folder open that the file is in', async () => {
      await mkdir(join(root, 'docs'))
      await writeFile(join(root, 'docs', 'a.md'), 'a')
      const project = await call(IpcChannel.openProject)
      filePick = join(root, 'docs', 'a.md')
      expect(await call(IpcChannel.openFile)).toEqual({ path: 'docs/a.md', project })
      expect(await call(IpcChannel.readFile, 'readme.md')).toBe('# hi')
    })

    it('leaves the one file that was open for another next to it', async () => {
      await writeFile(join(root, 'other.md'), 'other')
      ipc.openLaunchTarget(fakeEvent().sender, { root, file: 'readme.md' })
      filePick = join(root, 'other.md')
      expect(await call(IpcChannel.openFile)).toMatchObject({ project: { file: 'other.md' } })
      await expect(call(IpcChannel.readFile, 'readme.md')).rejects.toThrow('Only other.md')
    })

    it('changes nothing if cancelled, or for a file the app can’t open', async () => {
      await call(IpcChannel.openProject)
      expect(await call(IpcChannel.openFile)).toBeNull()
      filePick = join(root, 'script.bin')
      await writeFile(filePick, '')
      await expect(call(IpcChannel.openFile)).rejects.toThrow('can’t open')
      expect(await call(IpcChannel.readFile, 'readme.md')).toBe('# hi')
    })
  })

  describe('Save As…', () => {
    const files = async () => (await readdir(root)).sort()

    it('writes to the picked file in the folder, and suggests the one that is open', async () => {
      const project = (await call(IpcChannel.openProject)) as ProjectInfo
      savePick = join(root, 'copy.md')
      expect(await call(IpcChannel.saveFileAs, 'readme.md', '# new')).toEqual({
        path: 'copy.md',
        project: {
          ...project,
          tree: [{ name: 'copy.md', path: 'copy.md', kind: 'file' }, ...project.tree],
        },
      })
      expect(saveSuggestions).toEqual([join(root, 'readme.md')])
      expect(await readFile(savePick, 'utf8')).toBe('# new')
      expect(await readFile(join(root, 'readme.md'), 'utf8')).toBe('# hi')
    })

    it('replaces the picked file, as the dialog has asked about that', async () => {
      await call(IpcChannel.openProject)
      savePick = join(root, 'readme.md')
      await call(IpcChannel.saveFileAs, 'readme.md', '# new')
      expect(await readFile(savePick, 'utf8')).toBe('# new')
      expect(await files()).toEqual(['readme.md'])
    })

    it('adds the extension to a name without one, but then replaces nothing', async () => {
      await call(IpcChannel.openProject)
      savePick = join(root, 'v1.2')
      const saved = await call(IpcChannel.saveFileAs, 'readme.md', 'x')
      expect(saved).toMatchObject({ path: 'v1.2.md' })
      savePick = join(root, 'readme')
      await expect(call(IpcChannel.saveFileAs, 'readme.md', 'x')).rejects.toThrow(
        'readme.md already exists',
      )
      expect(await readFile(join(root, 'readme.md'), 'utf8')).toBe('# hi')
      expect(await files()).toEqual(['readme.md', 'v1.2.md'])
    })

    it('makes a text file of a name without an extension, if the original has none', async () => {
      await writeFile(join(root, 'Makefile'), 'all:')
      await call(IpcChannel.openProject)
      savePick = join(root, 'Dockerfile')
      expect(await call(IpcChannel.saveFileAs, 'Makefile', 'x')).toMatchObject({
        path: 'Dockerfile',
      })
      savePick = join(root, 'other')
      expect(await call(IpcChannel.saveFileAs, 'Makefile', 'x')).toMatchObject({
        path: 'other.txt',
      })
    })

    it('stays inside the folder, also through links', async () => {
      await call(IpcChannel.openProject)
      await mkdir(join(base, 'elsewhere'))
      await symlink(join(base, 'elsewhere'), join(root, 'link'))
      await symlink(join(base, 'outside.md'), join(root, 'out.md'))
      for (const target of ['../outside.md', 'link/a.md', 'out.md', '..']) {
        savePick = join(root, target)
        await expect(call(IpcChannel.saveFileAs, 'readme.md', 'x')).rejects.toThrow()
      }
      expect(await readFile(join(base, 'outside.md'), 'utf8')).toBe('secret')
      expect(await readdir(join(base, 'elsewhere'))).toEqual([])
    })

    it('drops the draft of the original, whose edits are in the new file', async () => {
      await call(IpcChannel.openProject)
      const draft = (path: string) => ({ kind: 'local', path })
      await call(IpcChannel.storeDocState, draft('readme.md'), new Uint8Array([1]))
      expect(await call(IpcChannel.saveFileAs, 'readme.md', 'x')).toBeNull()
      savePick = join(root, 'readme.md')
      await call(IpcChannel.saveFileAs, 'readme.md', 'x')
      expect(await call(IpcChannel.loadDocState, draft('readme.md'))).not.toBeNull()
      savePick = join(root, 'copy.md')
      await call(IpcChannel.saveFileAs, 'readme.md', 'x')
      expect(await call(IpcChannel.loadDocState, draft('readme.md'))).toBeNull()
    })

    it('file mode: goes on with the new file and leaves the old one', async () => {
      await mkdir(join(root, 'docs'))
      ipc.openLaunchTarget(fakeEvent().sender, { root, file: 'readme.md' })
      await expect(call(IpcChannel.saveFileAs, 'other.md', 'x')).rejects.toThrow('Only readme.md')
      savePick = join(root, 'docs', 'copy.md')
      expect(await call(IpcChannel.saveFileAs, 'readme.md', 'x')).toEqual({
        path: 'copy.md',
        project: {
          name: 'docs',
          tree: [{ name: 'copy.md', path: 'copy.md', kind: 'file' }],
          file: 'copy.md',
        },
      })
      expect(await call(IpcChannel.readFile, 'copy.md')).toBe('x')
      await expect(call(IpcChannel.readFile, 'readme.md')).rejects.toThrow('Only copy.md')
    })
  })

  it('round-trips document state for local and remote documents', async () => {
    await call(IpcChannel.openProject)
    const local = { kind: 'local', path: 'readme.md' }
    const remote = { kind: 'remote', docId: 'doc1' }
    expect(await call(IpcChannel.loadDocState, local)).toBeNull()
    await call(IpcChannel.storeDocState, local, new Uint8Array([1, 2, 3]))
    await call(IpcChannel.storeDocState, remote, new Uint8Array([9]))
    expect(await call(IpcChannel.loadDocState, local)).toEqual(new Uint8Array([1, 2, 3]))
    expect(await call(IpcChannel.loadDocState, remote)).toEqual(new Uint8Array([9]))
    await expect(call(IpcChannel.loadDocState, { kind: 'remote', docId: '../x' })).rejects.toThrow()
  })

  it('reports document state writes in flight, so quitting can wait for them', async () => {
    const remote = { kind: 'remote', docId: 'doc1' }
    expect(ipc.pendingWrites()).toBeNull()
    const write = call(IpcChannel.storeDocState, remote, new Uint8Array([7]))
    const pending = ipc.pendingWrites()
    expect(pending).not.toBeNull()
    await pending
    expect(await call(IpcChannel.loadDocState, remote)).toEqual(new Uint8Array([7]))
    await write
    expect(ipc.pendingWrites()).toBeNull()
  })

  it('waits for files being saved too', async () => {
    await call(IpcChannel.openProject)
    const write = call(IpcChannel.saveFile, 'readme.md', '# last words', null)
    await ipc.pendingWrites()
    expect(await readFile(join(root, 'readme.md'), 'utf8')).toBe('# last words')
    await write
    const refused = call(IpcChannel.saveFile, 'readme.md', '# more', '# other')
    await ipc.pendingWrites()
    expect(await refused).toBe(false)
    expect(ipc.pendingWrites()).toBeNull()
  })

  it('stores credentials encrypted and clears them', async () => {
    const credentials = { username: 'ana', token: 'secret-token' }
    await call(IpcChannel.storeCredentials, credentials)
    const raw = await readFile(credentialsFile(join(base, 'user-data'), server!), 'utf8')
    expect(raw).not.toContain('secret-token')
    expect(await call(IpcChannel.loadCredentials)).toEqual(credentials)
    await call(IpcChannel.clearCredentials)
    expect(await call(IpcChannel.loadCredentials)).toBeNull()
  })

  it('keeps credentials per server, and none without a server', async () => {
    await call(IpcChannel.storeCredentials, { username: 'ana', token: 'one' })
    await call(IpcChannel.setServer, 'two.example/ignored/path')
    expect(server).toBe('https://two.example')
    expect(await call(IpcChannel.getServer)).toBe('https://two.example')
    expect(await call(IpcChannel.loadCredentials)).toBeNull()
    await call(IpcChannel.storeCredentials, { username: 'bo', token: 'two' })
    await call(IpcChannel.setServer, 'https://one.example')
    expect(await call(IpcChannel.loadCredentials)).toEqual({ username: 'ana', token: 'one' })

    await call(IpcChannel.setServer, null)
    expect(await call(IpcChannel.loadCredentials)).toBeNull()
    await expect(
      call(IpcChannel.storeCredentials, { username: 'ana', token: 't' }),
    ).rejects.toThrow()
  })

  it('refuses server addresses that are not http(s)', async () => {
    await expect(call(IpcChannel.setServer, 'file:///etc')).rejects.toThrow()
    await expect(call(IpcChannel.setServer, 42)).rejects.toThrow()
    expect(server).toBe('https://one.example')
  })

  it('makes one key per machine and signs login challenges for the chosen server only', async () => {
    expect(await call(IpcChannel.keyInfo)).toBeNull()
    await expect(call(IpcChannel.signLogin, 'nonce')).rejects.toThrow(/no key/)
    const info = (await call(IpcChannel.generateKey)) as KeyInfo
    expect(info.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
    expect(info.publicKey).toContain('BEGIN PUBLIC KEY')
    expect(JSON.stringify(info)).not.toContain('PRIVATE')
    await expect(call(IpcChannel.generateKey)).rejects.toThrow(/already has a key/)

    const signed = (await call(IpcChannel.signLogin, 'abc_123')) as SignedLogin
    expect(signed.origin).toBe('https://one.example')
    expect(signed.publicKey).toBe(info.publicKey)
    const message = Buffer.from('co-write-login\nhttps://one.example\nabc_123')
    expect(verify(null, message, info.publicKey, Buffer.from(signed.signature, 'base64'))).toBe(
      true,
    )

    // Only nonces: nothing that could smuggle another message in.
    await expect(call(IpcChannel.signLogin, 'abc\nhttps://evil')).rejects.toThrow()
    server = null
    await expect(call(IpcChannel.signLogin, 'abc')).rejects.toThrow(/server/)
  })

  it('keeps the private key encrypted at rest', async () => {
    await call(IpcChannel.generateKey)
    const stored = await readFile(join(base, 'user-data', 'key.bin'), 'utf8')
    expect(stored).not.toContain('PRIVATE KEY')
  })

  it('exports the private key to a file only the user can read, and imports it again', async () => {
    const info = (await call(IpcChannel.generateKey)) as KeyInfo
    expect(await call(IpcChannel.exportKey)).toBe(false) // cancelled
    keyFilePick = join(base, 'my-key.pem')
    expect(await call(IpcChannel.exportKey)).toBe(true)
    expect((await stat(keyFilePick)).mode & 0o777).toBe(0o600)
    expect(await readFile(keyFilePick, 'utf8')).toContain('BEGIN PRIVATE KEY')

    // Another machine (fresh user data) imports it and has the same identity.
    handlers = new Map()
    registerIpc({
      ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
      windowFor: () => null,
      pickFolder: async () => root,
      pickKeyFile: async () => keyFilePick,
      appOrigin: APP,
      userDataDir: join(base, 'other-machine'),
      cipher: {
        available: true,
        encrypt: (p: string) => Buffer.from(p),
        decrypt: (b: Uint8Array) => Buffer.from(b).toString(),
      },
      server: { current: () => server, change: async () => {} },
    } as never)
    expect(await call(IpcChannel.importKey)).toEqual(info)
    expect(await call(IpcChannel.keyInfo)).toEqual(info)
  })

  it('imports only Ed25519 private keys', async () => {
    keyFilePick = join(base, 'rsa.pem')
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey
    await writeFile(keyFilePick, rsa.export({ format: 'pem', type: 'pkcs8' }))
    await expect(call(IpcChannel.importKey)).rejects.toThrow(/Ed25519/)
    await writeFile(keyFilePick, 'hello')
    await expect(call(IpcChannel.importKey)).rejects.toThrow(/PEM/)
    expect(await call(IpcChannel.keyInfo)).toBeNull()
  })

  it('without a keychain, keeps the key as SSH does: a file only its owner can read', async () => {
    handlers = new Map()
    const noKeychain = {
      ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
      windowFor: () => null,
      pickFolder: async () => root,
      pickKeyFile: async () => keyFilePick,
      appOrigin: APP,
      userDataDir: join(base, 'no-keychain'),
      cipher: { available: false, encrypt: () => new Uint8Array(), decrypt: () => '' },
      server: { current: () => server, change: async () => {} },
    }
    registerIpc(noKeychain as never)
    const info = await call(IpcChannel.generateKey)
    const file = join(base, 'no-keychain', 'key.bin')
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await readFile(file, 'utf8')).toContain('BEGIN PRIVATE KEY')
    // The next run finds it again.
    handlers = new Map()
    registerIpc(noKeychain as never)
    expect(await call(IpcChannel.keyInfo)).toEqual(info)
  })

  it('signs in with a provider in the browser, through the chosen server only', async () => {
    const result = (await call(IpcChannel.oauthSignIn, 'github')) as OAuthCode
    const url = new URL(opened[0]!)
    expect(url.origin + url.pathname).toBe('https://one.example/api/oauth/github/start')
    expect(result.code).toBe('one-time')
    const challenge = createHash('sha256').update(result.verifier).digest('base64url')
    expect(url.searchParams.get('code_challenge')).toBe(challenge)

    await expect(call(IpcChannel.oauthSignIn, '../evil')).rejects.toThrow()
    server = null
    await expect(call(IpcChannel.oauthSignIn, 'github')).rejects.toThrow(/server/)
    expect(opened).toHaveLength(1)
  })
})
