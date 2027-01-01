import { fileKind, isImage, MAX_EXPORT_LENGTH, type ExportFormat } from '@co-write/shared'
import type { Root } from 'hast'
import { assetIntents } from '@/features/assets/intent'
import { diagramIntents } from '@/features/diagrams/intent'
import { localPath, useDocument } from '@/features/document/model'
import { useProject } from '@/features/project/model'
import { previewIntents } from '@/features/preview/intent'
import { useSettings } from '@/features/settings/model'
import { formatBytes } from '@/kit/bytes'
import { remoteMessage } from '@/kit/errors'
import { exportPage, partsOf } from '@/kit/export-page'
import { resolveLink } from '@/kit/links'
import { schedule, type Schedule } from '@/kit/schedule'
import { themeCss, themeOf, type Theme } from '@/kit/themes'
import css from '@/styles/export.css?inline'
import { useExport } from './model'
import { exportRepository, type ExportRepository } from './repository'

interface Open {
  readonly title: string
  /** Null for a shared document. */
  readonly path: string | null
  /** Another one for every document that is opened. */
  readonly session: number
}

export interface ExportDeps {
  readonly model: typeof useExport
  readonly repository: ExportRepository
  readonly css: string
  readonly theme: () => Theme
  readonly open: () => Open | null
  /** The open document, rendered; null if it has no pages. */
  readonly page: () => Promise<Root | null>
  readonly draw: typeof diagramIntents.draw
  readonly embed: typeof assetIntents.embed
  readonly schedule: Schedule
}

const NOTICE_MS = 8_000
const DONE: Readonly<Record<ExportFormat, string>> = {
  html: 'Exported as HTML',
  pdf: 'Exported as PDF',
  print: 'Sent to the printer',
}
const TOO_LARGE = `It is larger than ${formatBytes(MAX_EXPORT_LENGTH)}`

/** Turns the open document into a page that stands on its own, to save, convert or print. */
export function createExportIntents(deps: ExportDeps) {
  const { model, repository } = deps
  let cancelNotice: (() => void) | null = null
  const tell = (notice: string, failed: boolean) => {
    model.getState().go({ tag: 'told', notice, failed })
    cancelNotice = deps.schedule(() => {
      cancelNotice = null
      model.getState().go({ tag: 'idle' })
    }, NOTICE_MS)
  }

  /** The images of the folder as text, by what the document calls them. */
  const embedAll = async (names: readonly string[], from: string | null) => {
    const images = new Map<string, string>()
    let length = 0
    for (const name of names) {
      const target = from === null ? null : resolveLink(name, from)
      if (target?.kind !== 'file' || !isImage(fileKind(target.path))) continue
      const image = await deps.embed(target.path)
      if (!image) continue
      length += image.length
      if (length > MAX_EXPORT_LENGTH) throw new Error(TOO_LARGE)
      images.set(name, image)
    }
    return images
  }

  const build = async (format: ExportFormat): Promise<{ html: string; title: string }> => {
    const open = deps.open()
    const tree = await deps.page()
    if (!open || !tree) throw new Error('Only Markdown and RTF documents can be exported')
    const parts = partsOf(tree)
    const images = await embedAll(parts.images, open.path)
    if (deps.open()?.session !== open.session) throw new Error('Another document was opened')

    // On the screen of whoever opens it a page looks as it does here; paper is white.
    const theme = format === 'html' ? deps.theme() : null
    const keyOf = (kind: string, source: string) => `${kind}\n${source}`
    const drawings = new Map(
      await Promise.all(
        parts.diagrams.map(
          async ({ kind, source }) =>
            [keyOf(kind, source), await deps.draw(kind, source, theme)] as const,
        ),
      ),
    )

    const title = open.path === null ? open.title : open.title.replace(/\.\w+$/, '')
    const html = exportPage(tree, {
      title,
      css: theme ? `${deps.css}@media screen{${themeCss(theme)}}` : deps.css,
      image: (src) => images.get(src) ?? null,
      diagram: (kind, source) => drawings.get(keyOf(kind, source)) ?? null,
    })
    if (html.length > MAX_EXPORT_LENGTH) throw new Error(TOO_LARGE)
    return { html, title }
  }

  return {
    /** Exports the open document as it is now. One at a time. */
    async start(format: ExportFormat): Promise<void> {
      if (model.getState().state.tag === 'working') return
      cancelNotice?.()
      cancelNotice = null
      model.getState().go({ tag: 'working' })
      try {
        const { html, title } = await build(format)
        if (await repository.write(format, html, title)) tell(DONE[format], false)
        else model.getState().go({ tag: 'idle' })
      } catch (error) {
        tell(`Not exported: ${remoteMessage(error)}`, true)
      }
    },
  }
}

/**
 * The document that is open; null if there is none, and while another folder is being opened: main
 * may be there already, and read the images of a file from the wrong one.
 */
export function openDocument(): Open | null {
  const { state } = useDocument.getState()
  if (!('session' in state)) return null
  const path = localPath(state)
  if (path !== null && useProject.getState().state.tag !== 'open') return null
  return { title: state.title, path, session: state.session }
}

export const exportIntents = createExportIntents({
  model: useExport,
  repository: exportRepository,
  css,
  theme: () => themeOf(useSettings.getState().state.settings),
  open: openDocument,
  page: () => previewIntents.page(),
  draw: (kind, source, theme) => diagramIntents.draw(kind, source, theme),
  embed: (path) => assetIntents.embed(path),
  schedule,
})
