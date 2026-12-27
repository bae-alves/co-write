/** The files the app opens, by extension. Everything else in a folder is neither listed nor touched. */
const EXTENSIONS = {
  markdown: ['md', 'markdown', 'mdown', 'mkd'],
  mermaid: ['mmd', 'mermaid'],
  plantuml: ['puml', 'plantuml', 'pu', 'iuml'],
  svg: ['svg'],
  rtf: ['rtf'],
  // prettier-ignore
  text: [
    'txt', 'text', 'log', 'nfo', 'srt', 'vtt', 'diff', 'patch',
    'json', 'jsonc', 'json5', 'jsonl', 'ndjson', 'geojson', 'yaml', 'yml', 'toml', 'csv', 'tsv',
    'ini', 'cfg', 'conf', 'config', 'properties', 'env',
    'xml', 'xsd', 'xsl', 'xslt', 'dtd', 'plist', 'rss', 'atom', 'opml', 'kml', 'gpx', 'xhtml',
    'html', 'htm', 'css', 'scss', 'sass', 'less', 'vue', 'svelte',
    'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'kt',
    'kts', 'scala', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'cs', 'swift', 'php', 'pl', 'lua', 'r',
    'dart', 'sql', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'gradle', 'cmake', 'tf', 'proto',
    'tex', 'bib', 'sty', 'cls', 'rst', 'adoc', 'asciidoc', 'org',
  ],
  pdf: ['pdf'],
  raster: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico'],
} as const

/** Texts without an extension, by name. People write the first ones in Markdown, too. */
const PROSE = new Set(['readme', 'changelog', 'license', 'licence', 'copying', 'authors', 'notice'])
// prettier-ignore
const TEXTS = new Set([
  ...PROSE, 'dockerfile', 'makefile', 'gnumakefile', 'jenkinsfile', 'vagrantfile', 'procfile',
  'gemfile', 'rakefile', '.env', '.editorconfig',
])

export type FileKind = keyof typeof EXTENSIONS
/** Edited as text in the source column. */
export type TextKind = Exclude<FileKind, 'raster' | 'pdf'>
/** Text that describes a diagram, which is drawn. */
export type DiagramKind = Extract<TextKind, 'mermaid' | 'plantuml'>

export interface ContentColumns {
  readonly source: boolean
  readonly preview: boolean
}
const BOTH: ContentColumns = { source: true, preview: true }
const SOURCE_ONLY: ContentColumns = { source: true, preview: false }
const PREVIEW_ONLY: ContentColumns = { source: false, preview: true }

const KINDS = new Map<string, FileKind>(
  (Object.keys(EXTENSIONS) as FileKind[]).flatMap((kind) =>
    EXTENSIONS[kind].map((extension) => [extension, kind] as const),
  ),
)

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

/** With its dot: `.md`; empty for names without one, like `Makefile` and `.env`. */
export const extensionOf = (path: string): string => /[^/](\.[^./]+)$/.exec(path)?.[1] ?? ''

export function fileKind(path: string): FileKind | null {
  if (TEXTS.has(nameOf(path).toLowerCase())) return 'text'
  return KINDS.get(extensionOf(path).slice(1).toLowerCase()) ?? null
}

/**
 * The name for a text or image made of `original`: `path`, with the extension of `original` unless it
 * says itself that it is such a file. `README` does not say that it is Markdown.
 */
export function namedAfter(original: string, path: string): string {
  const vague = PROSE.has(nameOf(path).toLowerCase()) && fileKind(original) === 'markdown'
  return isSameSort(original, path) && !vague ? path : path + (extensionOf(original) || '.txt')
}

/** The extensions of the kinds that `fits` accepts, for file dialogs. */
export const extensionsOf = (fits: (kind: FileKind) => boolean): string[] =>
  (Object.keys(EXTENSIONS) as FileKind[]).filter(fits).flatMap((kind) => EXTENSIONS[kind])

export const isTextKind = (kind: FileKind | null): kind is TextKind =>
  kind !== null && kind !== 'raster' && kind !== 'pdf'

/** Whether both are text, images or PDFs, so that one can be renamed to the other. */
export function isSameSort(a: string, b: string): boolean {
  const [sortOfA, sortOfB] = [a, b].map((path) => {
    const kind = fileKind(path)
    return isTextKind(kind) ? 'text' : kind
  })
  return sortOfA !== null && sortOfA === sortOfB
}

/** Shown as an image, embedded or opened. An SVG is both. */
export const isImage = (kind: FileKind | null): boolean => kind === 'svg' || kind === 'raster'

/** The columns there is something to show in for a kind of file; an image has facts for a source. */
export const columnsOf = (kind: FileKind | null): ContentColumns =>
  kind === 'text' ? SOURCE_ONLY : kind === 'pdf' ? PREVIEW_ONLY : BOTH

export const isDiagram = (kind: FileKind | null): kind is DiagramKind =>
  kind === 'mermaid' || kind === 'plantuml'
