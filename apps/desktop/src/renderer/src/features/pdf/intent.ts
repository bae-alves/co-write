import { remoteMessage } from '@/kit/errors'
import { stepScale, wheelScale } from '@/kit/zoom'
import { usePdf, type Pdf } from './model'
import { pdfRepository, type PageDrawing, type PdfFile, type PdfRepository } from './repository'

export interface PdfDeps {
  readonly model: typeof usePdf
  readonly repository: PdfRepository
}

const MIN_ZOOM = 0.5
const MAX_ZOOM = 3

/** The PDF that is open. There is one at a time, and it can only be read. */
export function createPdfIntents({ model, repository }: PdfDeps) {
  const state = () => model.getState().state
  const go = (next: Pdf) => model.getState().go(next)
  let current: { readonly path: string; file: PdfFile | null } | null = null
  /** Of the newest read; answers of older ones don't count. */
  let version = 0
  /** Where the reader was in each file, for when it is shown again. */
  const places = new Map<string, Pick<Extract<Pdf, { tag: 'open' }>, 'zoom' | 'top'>>()
  const START = { zoom: 1, top: 0 }

  const load = async (path: string) => {
    const mine = ++version
    const file = await repository.open(path).catch((error: unknown) => remoteMessage(error))
    if (mine !== version || !current) {
      if (typeof file !== 'string') file.close()
      return
    }
    const now = state()
    if (typeof file === 'string') {
      // It may be half written. There will be another change when it is complete.
      if (now.tag !== 'open') go({ tag: 'failed', path, reason: file })
      return
    }
    current.file?.close()
    current.file = file
    const { pages, ratio } = file
    const { zoom, top } = now.tag === 'open' ? now : (places.get(path) ?? START)
    go({ tag: 'open', path, pages, ratio, version: mine, zoom, top })
  }

  const close = () => {
    version++
    current?.file?.close()
    current = null
  }

  const zoom = (next: (zoom: number) => number) => {
    const now = state()
    if (now.tag !== 'open') return
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next(now.zoom)))
    places.set(now.path, { ...(places.get(now.path) ?? START), zoom })
    go({ ...now, zoom })
  }

  return {
    /** A view shows the file at `path`. Returns the function to call when it goes away. */
    open(path: string): () => void {
      close()
      const mine = (current = { path, file: null })
      go({ tag: 'loading', path })
      void load(path)
      return () => {
        if (current !== mine) return
        close()
        go({ tag: 'closed' })
      }
    },

    /** A file of the folder changed. The old pages stay until the new ones are there. */
    changed(path: string): void {
      if (current?.path === path) void load(path)
    },

    /** The reader scrolled to `top`, in widths of a page. */
    scrolled(top: number): void {
      const now = state()
      if (now.tag === 'open') places.set(now.path, { zoom: now.zoom, top })
    },

    /** Another folder is open, where the same paths are other files. */
    forget: () => places.clear(),

    /** Draws a page for the view; null if that is not wanted any more. */
    async draw(page: number, width: number, signal: AbortSignal): Promise<PageDrawing | null> {
      const file = current?.file
      if (!file) return null
      try {
        const drawing = await file.draw(page, width, signal)
        return signal.aborted ? null : drawing
      } catch (error) {
        if (signal.aborted || current?.file !== file) return null
        throw error
      }
    },

    zoomIn: () => zoom((scale) => stepScale(scale, 1)),
    zoomOut: () => zoom((scale) => stepScale(scale, -1)),
    zoomBy: (wheelDelta: number) => zoom((scale) => wheelScale(scale, wheelDelta)),
    fit: () => zoom(() => 1),
  }
}

export const pdfIntents = createPdfIntents({ model: usePdf, repository: pdfRepository })
