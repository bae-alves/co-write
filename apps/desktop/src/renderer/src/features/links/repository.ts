import { requireApi } from '@/server/repository'

export interface LinksRepository {
  /** Opens a web or mail address in the system's default program. */
  openExternal(url: string): Promise<void>
}

export const linksRepository: LinksRepository = {
  openExternal: (url) => requireApi('Opening links needs the desktop app').openExternal(url),
}
