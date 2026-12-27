import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EXPORT_CSP } from '@co-write/shared'
import type { BrowserWindowConstructorOptions } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPaper, exportName, writeExport } from './export'

type Cancel = (details: { url: string }, answer: (r: { cancel: boolean }) => void) => void
type Print = (options: object, done: (ok: boolean, reason: string) => void) => void

/** Plays Electron: loading a page asks the session's handler for it. */
function fakeElectron() {
  let serve: ((request: { url: string }) => Response) | null = null
  let block: Cancel | null = null
  const partitions: string[] = []
  const windows: { options: BrowserWindowConstructorOptions; destroyed: boolean }[] = []
  const loaded: Response[] = []
  const asked: string[] = []
  const denied: string[] = []
  const contents = {
    printToPDF: vi.fn<(options: object) => Promise<Buffer>>(async () => Buffer.from('%PDF')),
    print: vi.fn<Print>((_options, done) => done(true, '')),
  }
  const session = {
    protocol: {
      isProtocolHandled: () => serve !== null,
      handle: vi.fn((_scheme: string, handler: typeof serve) => (serve = handler)),
    },
    webRequest: { onBeforeRequest: (handler: Cancel) => (block = handler) },
  }
  class Window {
    entry
    webContents = {
      ...contents,
      setWindowOpenHandler: (handler: () => { action: string }) => denied.push(handler().action),
      on: (name: string, handler: (event: { preventDefault(): void }) => void) =>
        handler({ preventDefault: () => denied.push(name) }),
    }
    constructor(options: BrowserWindowConstructorOptions) {
      this.entry = { options, destroyed: false }
      windows.push(this.entry)
    }
    async loadURL(url: string) {
      asked.push(url)
      loaded.push(serve!({ url }))
    }
    destroy() {
      this.entry.destroyed = true
    }
  }
  const cancelled = (url: string) => {
    let answer = null as boolean | null
    block!({ url }, ({ cancel }) => (answer = cancel))
    return answer
  }
  const electron = {
    BrowserWindow: Window,
    session: {
      fromPartition: (name: string) => {
        partitions.push(name)
        return session
      },
    },
  }
  const paper = createPaper(electron as never, 'A4')
  return { paper, partitions, windows, asked, loaded, denied, contents, session, cancelled }
}

describe('the window that makes a PDF or prints', () => {
  it('shows the page and nothing else, and goes away', async () => {
    const { paper, partitions, windows, loaded, contents } = fakeElectron()
    expect(await paper.pdf('<p>Olá</p>')).toEqual(Buffer.from('%PDF'))
    expect(await loaded[0]!.text()).toBe('<p>Olá</p>')
    expect(loaded[0]!.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
    expect(loaded[0]!.headers.get('Content-Security-Policy')).toBe(EXPORT_CSP)
    expect(contents.printToPDF).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ printBackground: true, pageSize: 'A4' }),
    )
    expect(partitions.some((name) => name.startsWith('persist:'))).toBe(false)
    expect(windows).toMatchObject([{ destroyed: true }])
  })

  it('has no scripts, no bridge and no way out', async () => {
    const { paper, windows, denied, cancelled, asked } = fakeElectron()
    await paper.pdf('x')
    const { show, webPreferences } = windows[0]!.options
    expect(show).toBe(false)
    expect(webPreferences).toMatchObject({
      javascript: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    })
    expect(webPreferences).not.toHaveProperty('preload')
    expect(denied).toEqual(expect.arrayContaining(['deny', 'will-navigate']))
    expect(cancelled('https://example.org/x.png')).toBe(true)
    expect(cancelled('file:///etc/passwd')).toBe(true)
    expect(cancelled('data:image/png;base64,AA')).toBe(false)
    expect(cancelled(asked[0]!)).toBe(false)
  })

  it('keeps pages apart that are made at the same time, and forgets them', async () => {
    const { paper, asked, loaded, session, windows } = fakeElectron()
    await Promise.all([paper.pdf('one'), paper.print('two')])
    expect(await Promise.all(loaded.map((page) => page.text()))).toEqual(['one', 'two'])
    expect(session.protocol.handle).toHaveBeenCalledOnce()
    const [, serve] = session.protocol.handle.mock.calls[0]!
    expect(new Set(asked).size).toBe(2)
    expect(asked.map((url) => serve!({ url }).status)).toEqual([404, 404])
    expect(windows.every(({ destroyed }) => destroyed)).toBe(true)
  })

  it('goes away when something fails, too', async () => {
    const { paper, windows, contents } = fakeElectron()
    contents.printToPDF.mockRejectedValueOnce(new Error('no paper'))
    await expect(paper.pdf('x')).rejects.toThrow('no paper')
    contents.print.mockImplementationOnce((_options, done) => done(false, 'Invalid printer'))
    await expect(paper.print('x')).rejects.toThrow('Invalid printer')
    expect(windows).toMatchObject([{ destroyed: true }, { destroyed: true }])
  })

  it('tells a cancelled dialog from a page that was printed', async () => {
    const { paper, contents } = fakeElectron()
    expect(await paper.print('x')).toBe(true)
    expect(contents.print).toHaveBeenCalledWith({ printBackground: true }, expect.any(Function))
    contents.print.mockImplementationOnce((_options, done) => done(false, 'Print job canceled'))
    expect(await paper.print('x')).toBe(false)
  })
})

describe('exportName', () => {
  it.each([
    ['Notes', 'Notes.html'],
    ['v1.2 plan', 'v1.2 plan.html'],
    ['../../etc/passwd', 'etc-passwd.html'],
    ['a\u0000b\nc', 'a-b-c.html'],
    ['.hidden', 'hidden.html'],
    ['  ', 'document.html'],
    ['..', 'document.html'],
  ])('%j → %s', (title, name) => {
    expect(exportName(title, 'html')).toBe(name)
  })
})

describe('writeExport', () => {
  let folder: string
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'co-write-export-'))
  })

  it('replaces the file that was picked, leaving nothing behind', async () => {
    const file = join(folder, 'a.html')
    await writeFile(file, 'old')
    await writeExport(file, 'html', 'new')
    expect(await readFile(file, 'utf8')).toBe('new')
    expect(await readdir(folder)).toEqual(['a.html'])
  })

  it('takes any name with the extension, in any case', async () => {
    await writeExport(join(folder, 'A.PDF'), 'pdf', Buffer.from([1, 2]))
    expect(await readdir(folder)).toEqual(['A.PDF'])
  })

  it('adds the extension, but the dialog has not asked about that file', async () => {
    await writeExport(join(folder, 'v1.2'), 'html', 'one')
    expect(await readFile(join(folder, 'v1.2.html'), 'utf8')).toBe('one')
    await expect(writeExport(join(folder, 'v1.2'), 'html', 'two')).rejects.toThrow(
      'v1.2.html already exists',
    )
    expect(await readFile(join(folder, 'v1.2.html'), 'utf8')).toBe('one')
    expect(await readdir(folder)).toEqual(['v1.2.html'])
  })

  it('leaves nothing behind when it fails', async () => {
    await expect(writeExport(join(folder, 'gone', 'a.html'), 'html', 'x')).rejects.toThrow('ENOENT')
    await writeFile(join(folder, 'a.html'), 'old')
    await mkdir(join(folder, 'b.html')) // written, but it can't take this one's place
    await expect(writeExport(join(folder, 'b.html'), 'html', 'x')).rejects.toThrow()
    expect((await readdir(folder)).sort()).toEqual(['a.html', 'b.html'])
  })
})
