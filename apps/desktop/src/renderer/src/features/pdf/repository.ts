import { lazy } from '@/kit/lazy'
import { requireApi } from '@/server/repository'

export interface PageDrawing {
  readonly canvas: HTMLCanvasElement
  /** How high the page is for its width. */
  readonly ratio: number
}

export interface PdfFile {
  readonly pages: number
  /** Of the first page. */
  readonly ratio: number
  /** Draws a page (from 1) to be shown `width` pixels wide. Rejects if `signal` stops it. */
  draw(page: number, width: number, signal: AbortSignal): Promise<PageDrawing>
  close(): void
}

export interface PdfRepository {
  /** Rejects with what is wrong with the file. */
  open(path: string): Promise<PdfFile>
}

/** A canvas beyond these can't be drawn on, or takes too much memory. */
const MAX_PIXELS = 2 ** 25
const MAX_SIDE = 2 ** 15

const engine = lazy(async () => {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return pdfjs
})

export const pdfRepository: PdfRepository = {
  async open(path) {
    const data = await requireApi('PDFs of a folder need the desktop app').readAsset(path)
    const pdfjs = await engine()
    const task = pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false })
    try {
      const file = await task.promise
      const pageAt = async (number: number) => {
        const page = await file.getPage(number)
        const { width, height } = page.getViewport({ scale: 1 })
        return { page, width, ratio: height / width }
      }
      const { ratio } = await pageAt(1)
      return {
        pages: file.numPages,
        ratio,
        async draw(number, shownWidth, signal) {
          const { page, width, ratio } = await pageAt(number)
          signal.throwIfAborted()
          const wide = Math.min(
            shownWidth * window.devicePixelRatio,
            Math.sqrt(MAX_PIXELS / ratio),
            MAX_SIDE / ratio,
          )
          const viewport = page.getViewport({ scale: wide / width })
          const canvas = document.createElement('canvas')
          canvas.width = Math.floor(viewport.width)
          canvas.height = Math.floor(viewport.height)
          const drawing = page.render({ canvas, viewport })
          const stop = () => drawing.cancel()
          signal.addEventListener('abort', stop)
          try {
            await drawing.promise
          } finally {
            signal.removeEventListener('abort', stop)
          }
          return { canvas, ratio }
        },
        close: () => void task.destroy(),
      }
    } catch (error) {
      void task.destroy()
      throw error instanceof Error && error.name === 'PasswordException'
        ? new Error('It is protected with a password')
        : error
    }
  },
}
