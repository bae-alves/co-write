import { requireApi } from '@/server/repository'

export interface LinksRepository {
  /** Opens a web or mail address in the system's default program. */
  openExternal(url: string): Promise<void>
  readFile(path: string): Promise<string>
}

export const linksRepository: LinksRepository = {
  readFile: (path) => requireApi('Reading files needs the desktop app').readFile(path),
  openExternal: (url) => requireApi('Opening links needs the desktop app').openExternal(url),
}
