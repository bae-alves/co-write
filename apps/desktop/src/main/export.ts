import { randomUUID } from 'node:crypto'
import { rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { EXPORT_CSP, type ExportFormat } from '@co-write/shared'
import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  PrintToPDFOptions,
  Session,
  WebContents,
} from 'electron'

/** Makes something to read on paper of an exported page. */
export interface Paper {
  pdf(html: string): Promise<Uint8Array>
  /** Shows the system's print dialog. False if it was cancelled. */
  print(html: string): Promise<boolean>
}

interface Electron {
  readonly BrowserWindow: new (options: BrowserWindowConstructorOptions) => BrowserWindow
  readonly session: { fromPartition(name: string): Session }
}

const SCHEME = 'export'
/** In memory: without `persist:`, nothing of it reaches the disk. */
const PARTITION = 'export'

const WINDOW: BrowserWindowConstructorOptions = {
  show: false,
  webPreferences: {
    partition: PARTITION,
    javascript: false,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    spellcheck: false,
  },
}

/** Loads pages in a hidden window that runs nothing, reaches nothing and has nothing but the page. */
export function createPaper(
  { BrowserWindow, session }: Electron,
  pageSize: PrintToPDFOptions['pageSize'],
): Paper {
  /** By address, while they are used. They are too large for a `data:` address. */
  const pages = new Map<string, string>()

  const openSession = () => {
    const { protocol, webRequest } = session.fromPartition(PARTITION)
    if (protocol.isProtocolHandled(SCHEME)) return
    protocol.handle(SCHEME, ({ url }) => {
      const html = pages.get(url)
      if (html === undefined) return new Response(null, { status: 404 })
      return new Response(html, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': EXPORT_CSP,
        },
      })
    })
    webRequest.onBeforeRequest(({ url }, answer) =>
      answer({ cancel: !url.startsWith(`${SCHEME}:`) && !url.startsWith('data:') }),
    )
  }

  const withPage = async <Result>(
    html: string,
    use: (contents: WebContents) => Promise<Result>,
  ): Promise<Result> => {
    openSession()
    const url = `${SCHEME}://page/${randomUUID()}`
    const window = new BrowserWindow(WINDOW)
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    pages.set(url, html)
    try {
      await window.loadURL(url)
      return await use(window.webContents)
    } finally {
      pages.delete(url)
      window.destroy()
    }
  }

  return {
    pdf: (html) =>
      withPage(html, (contents) => contents.printToPDF({ printBackground: true, pageSize })),
    print: (html) =>
      withPage(
        html,
        (contents) =>
          new Promise((resolve, reject) =>
            contents.print({ printBackground: true }, (printed, reason) => {
              if (printed || /cancel/i.test(reason)) resolve(printed)
              else reject(new Error(reason))
            }),
          ),
      ),
  }
}

/** A file name for the document called `title`. */
export function exportName(title: string, extension: string): string {
  // eslint-disable-next-line no-control-regex -- they have no place in a file name
  const name = title.replace(/[/\u0000-\u001f]+/g, '-').replace(/^[\s.-]+|\s+$/g, '')
  return `${name || 'document'}.${extension}`
}

/**
 * Writes to the file that was picked, via a temp file so that nobody finds half of it. A name
 * without the extension gets it, but the dialog has only asked about replacing the one it was given.
 */
export async function writeExport(
  picked: string,
  format: Exclude<ExportFormat, 'print'>,
  content: string | Uint8Array,
): Promise<void> {
  if (extname(picked).toLowerCase() !== `.${format}`) {
    const file = `${picked}.${format}`
    return writeFile(file, content, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      throw error.code === 'EEXIST' ? new Error(`${basename(file)} already exists`) : error
    })
  }
  const temp = join(dirname(picked), `.${basename(picked)}.co-write-${randomUUID()}.tmp`)
  try {
    await writeFile(temp, content, { flag: 'wx' })
    await rename(temp, picked)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}
