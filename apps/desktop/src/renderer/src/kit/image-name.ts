import { fileKind, isImage } from '@co-write/shared'

/** For images that come without a usable name, as from the clipboard. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/svg+xml': 'svg',
}

/** What a dropped or pasted file says about itself. */
export type FileLabel = Pick<File, 'name' | 'type'>

function extensionOf({ name, type }: FileLabel): string | null {
  if (isImage(fileKind(`x${name}`))) return name.split('.').at(-1)!.toLowerCase()
  return EXTENSIONS[type] ?? null
}

/** Whether the app can show the file as an image. */
export const isImageFile = (file: FileLabel): boolean => extensionOf(file) !== null

/**
 * The name to store an image under: its own, the time so that it is new, and nothing that would
 * need escaping in a link. Null if the app can't show it.
 */
export function imageFileName(file: FileLabel, at: Date): string | null {
  const extension = extensionOf(file)
  if (!extension) return null
  const name = file.name.split(/[\\/]/).at(-1)!
  const stem = name
    .replace(/\.[^.]*$/, '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}_]+/gu, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '')
  const two = (n: number) => String(n).padStart(2, '0')
  const date = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`
  return `${stem || 'image'}-${date}-${time}.${extension}`
}
