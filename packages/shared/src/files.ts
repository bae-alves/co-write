/** The files the app opens, by extension. Everything else in a folder is neither listed nor touched. */
const EXTENSIONS = {
  markdown: ['md', 'markdown', 'mdown', 'mkd'],
  mermaid: ['mmd', 'mermaid'],
  plantuml: ['puml', 'plantuml', 'pu', 'iuml'],
  svg: ['svg'],
  raster: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico'],
} as const

export type FileKind = keyof typeof EXTENSIONS
/** Edited as text in the source column. */
export type TextKind = Exclude<FileKind, 'raster'>
/** Text that describes a diagram, which is drawn. */
export type DiagramKind = Extract<TextKind, 'mermaid' | 'plantuml'>

const KINDS = new Map<string, FileKind>(
  (Object.keys(EXTENSIONS) as FileKind[]).flatMap((kind) =>
    EXTENSIONS[kind].map((extension) => [extension, kind] as const),
  ),
)

export function fileKind(path: string): FileKind | null {
  const [, extension] = /[^/]\.([a-z]+)$/i.exec(path) ?? []
  return KINDS.get(extension?.toLowerCase() ?? '') ?? null
}

/** The extensions of the kinds that `fits` accepts, for file dialogs. */
export const extensionsOf = (fits: (kind: FileKind) => boolean): string[] =>
  (Object.keys(EXTENSIONS) as FileKind[]).filter(fits).flatMap((kind) => EXTENSIONS[kind])

export const isTextKind = (kind: FileKind | null): kind is TextKind =>
  kind !== null && kind !== 'raster'

/** Shown as an image, embedded or opened. An SVG is both. */
export const isImage = (kind: FileKind | null): boolean => kind === 'svg' || kind === 'raster'

export const isDiagram = (kind: FileKind | null): kind is DiagramKind =>
  kind === 'mermaid' || kind === 'plantuml'
