import type { ExportFormat } from '@co-write/shared'
import { requireApi } from '@/server/repository'

export interface ExportRepository {
  /** Saves or prints a page as the user wants. False if they cancel. */
  write(format: ExportFormat, html: string, title: string): Promise<boolean>
}

export const exportRepository: ExportRepository = {
  write: (format, html, title) =>
    requireApi('Exporting needs the desktop app').exportDocument(format, html, title),
}
