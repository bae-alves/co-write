/** The files the app opens, by extension. Everything else in a folder is neither listed nor touched. */
const EXTENSIONS = {
  markdown: ['md', 'markdown', 'mdown', 'mkd'],
  svg: ['svg'],
  raster: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico'],
} as const

export type FileKind = keyof typeof EXTENSIONS

const KINDS = new Map<string, FileKind>(
  (Object.keys(EXTENSIONS) as FileKind[]).flatMap((kind) =>
    EXTENSIONS[kind].map((extension) => [extension, kind] as const),
  ),
)

export function fileKind(path: string): FileKind | null {
  const [, extension] = /[^/]\.([a-z]+)$/i.exec(path) ?? []
  return KINDS.get(extension?.toLowerCase() ?? '') ?? null
}

/** Edited as text in the source column. */
export const isTextKind = (kind: FileKind | null): boolean => kind !== null && kind !== 'raster'

/** Shown as an image, embedded or opened. An SVG is both. */
export const isImage = (kind: FileKind | null): boolean => kind === 'svg' || kind === 'raster'
