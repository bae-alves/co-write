import { z } from 'zod'
import { COMMANDS, type MenuCommand } from './commands'

export { IpcChannel, USED_BEFORE } from './channels'

export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const MAX_DOC_STATE_BYTES = 64 * 1024 * 1024
/** Of an image file, read or written. */
export const MAX_ASSET_BYTES = 20 * 1024 * 1024
export const MAX_PDF_BYTES = 100 * 1024 * 1024

/** Of an exported page, in characters. Nearly all of a large one are its images, in ASCII. */
export const MAX_EXPORT_LENGTH = 50 * 1024 * 1024

export const ExportFormatSchema = z.enum(['html', 'pdf', 'print'])
export type ExportFormat = z.infer<typeof ExportFormatSchema>
export const ExportPageSchema = z.string().min(1).max(MAX_EXPORT_LENGTH)
/** What the document is called, for a file name to be made of. */
export const ExportTitleSchema = z.string().max(500)

/** Of exported pages, which hold all they need. Whoever opens one runs nothing and tells nobody. */
export const EXPORT_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'"

/** A path relative to the project root, `/`-separated. Main still resolves and confines it. */
export const RelativePathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) => !p.includes('\0'), 'NUL in path')

/** Limited in UTF-8 bytes, like reading: anything saved can be opened again. */
export const FileContentSchema = z
  .string()
  .max(MAX_FILE_BYTES)
  .refine((s) => new TextEncoder().encode(s).byteLength <= MAX_FILE_BYTES, 'File too large')

export const ServerDocIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)

/** Which document a persisted Yjs state belongs to. */
export const DocRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local'), path: RelativePathSchema }).strict(),
  z.object({ kind: z.literal('remote'), docId: ServerDocIdSchema }).strict(),
])
export type DocRef = z.infer<typeof DocRefSchema>

export const DocStateSchema = z
  .instanceof(Uint8Array)
  .refine((bytes) => bytes.byteLength <= MAX_DOC_STATE_BYTES, 'Document state too large')

export const AssetSchema = z
  .instanceof(Uint8Array)
  .refine((bytes) => bytes.byteLength > 0, 'Empty image')
  .refine((bytes) => bytes.byteLength <= MAX_ASSET_BYTES, 'Image too large')

/**
 * The co-write server the user chose, as an origin (`https://write.example.org`). Paths are
 * dropped: the API lives at the root of the origin.
 */
export const ServerUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .transform((value, ctx) => {
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`)
      if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname) return url.origin
    } catch {
      // reported below
    }
    ctx.addIssue({
      code: 'custom',
      message: 'Enter the server address, e.g. https://write.example.org',
    })
    return z.NEVER
  })

const EXTERNAL_SCHEMES = new Set(['http:', 'https:', 'mailto:'])

/** Whether `url` is something to hand to the user's browser or mail program, and nothing else. */
export const isExternalUrl = (url: string): boolean =>
  URL.canParse(url) && EXTERNAL_SCHEMES.has(new URL(url).protocol)

export const ExternalUrlSchema = z
  .string()
  .max(8192)
  .refine((url) => url === url.trim() && isExternalUrl(url), 'Not a web or mail address')

/** A sign-in nonce from `POST /api/auth/challenge`; main signs nothing else. */
export const NonceSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)

/** An OAuth provider id as `/api/instance` lists them (`github`, `oidc`). */
export const ProviderIdSchema = z.string().regex(/^[a-z0-9-]{1,32}$/)

/** What the browser brought back from an OAuth sign-in, to redeem at `POST /api/oauth/token`. */
export interface OAuthCode {
  readonly code: string
  readonly verifier: string
}

/** This machine's key, as far as the renderer may know it: the public half. */
export interface KeyInfo {
  /** Ed25519, SPKI PEM. */
  readonly publicKey: string
  /** `SHA256:<base64>`, as the server shows it. */
  readonly fingerprint: string
}

/** What main returns for a nonce: everything the server needs to check the signature. */
export interface SignedLogin {
  readonly publicKey: string
  /** The server the nonce was signed for: the chosen server. */
  readonly origin: string
  readonly signature: string
}

/** Languages whose dictionaries ship with the app (`apps/desktop/scripts/fetch-dictionaries.mjs`). */
export const SPELLCHECK_LANGUAGES = ['en-US', 'en-GB', 'pt-BR', 'es-ES', 'fr-FR', 'de-DE'] as const
export const SpellcheckLanguagesSchema = z
  .array(z.enum(SPELLCHECK_LANGUAGES))
  .max(SPELLCHECK_LANGUAGES.length)
export type SpellcheckLanguage = (typeof SPELLCHECK_LANGUAGES)[number]

export const CredentialsSchema = z
  .object({
    username: z.string().min(1).max(64),
    token: z.string().min(1).max(512),
  })
  .strict()
export type Credentials = z.infer<typeof CredentialsSchema>

/** The commands main may send to the renderer: exactly the catalog in `commands.ts`. */
export const MenuCommandSchema = z.enum(COMMANDS.map((command) => command.id))

export interface FileNode {
  readonly name: string
  /** Relative to the project root, `/`-separated. */
  readonly path: string
  readonly kind: 'file' | 'dir'
  readonly children?: readonly FileNode[]
}

export interface ProjectInfo {
  readonly name: string
  readonly tree: readonly FileNode[]
  /**
   * File mode (`co-write notes.md`): only this file is open, not the folder around it, and it is
   * the only file the window may touch. Absent in folder mode.
   */
  readonly file?: string
}

/** A folder opened before. */
export interface RecentFolder {
  readonly id: string
  readonly name: string
  /** To tell it from others of that name; not a path to do anything with. */
  readonly path: string
}

/** A `RecentFolder`'s id, all the renderer can open one by. */
export const RecentIdSchema = z.string().regex(/^[0-9a-f]{16}$/)

/** A color theme of a VS Code extension on this machine. */
export interface InstalledTheme {
  readonly id: string
  readonly name: string
}

/** An `InstalledTheme`'s id, all the renderer can ask for one by. */
export const InstalledThemeIdSchema = z.string().regex(/^[0-9a-f]{16}$/)

/** Of a window: a solid color, as the renderer writes them. */
export const BackgroundSchema = z.string().regex(/^#[0-9a-f]{6}$/)

/** What a window shows after a file dialog. */
export interface OpenedFile {
  readonly project: ProjectInfo
  /** The file that was picked, in that project. */
  readonly path: string
}

/** What to look for in the documents of a project. */
export const SearchQuerySchema = z
  .object({
    text: z.string().min(1).max(1000),
    /** `text` is a regular expression, matched line by line. */
    regex: z.boolean(),
    caseSensitive: z.boolean(),
    wholeWord: z.boolean(),
  })
  .strict()
export type SearchQuery = z.infer<typeof SearchQuerySchema>

/** An open document as it is on screen, which is not saved. */
export const OpenTextSchema = z
  .object({ path: RelativePathSchema, content: FileContentSchema })
  .strict()
export type OpenText = z.infer<typeof OpenTextSchema>

export interface SearchMatch {
  /** Counting from 1, as `col`. */
  readonly line: number
  readonly col: number
  readonly length: number
  /** The line it is on, for showing: `before`, `match` and `after` are cut if they are long. */
  readonly before: string
  readonly match: string
  readonly after: string
}

export interface FileMatches {
  readonly path: string
  readonly matches: readonly SearchMatch[]
}

export interface SearchResults {
  readonly files: readonly FileMatches[]
  /** There may be more: too much was found, or it took too long. */
  readonly truncated: boolean
}

export type ProjectChange =
  | { readonly kind: 'tree'; readonly tree: readonly FileNode[] }
  | { readonly kind: 'file'; readonly path: string }

/** What the page does itself of what the menu of a file offers. */
export type FileMenuChoice = 'open' | 'rename' | 'trash'

/** What preload exposes as `window.api`. */
export interface CoWriteApi {
  /** Whether co-write has been used on this machine before it was started this time. */
  readonly usedBefore: boolean
  /** Shows a folder picker; the chosen folder becomes the only place file calls may touch. */
  openProject(): Promise<ProjectInfo | null>
  /**
   * Shows a file picker. A file in the open folder leaves that open; any other is opened on its own
   * (file mode). Null if cancelled.
   */
  openFile(): Promise<OpenedFile | null>
  listProject(): Promise<ProjectInfo | null>
  /** File mode → folder mode: opens the folder that holds the file. */
  openFileFolder(): Promise<ProjectInfo | null>
  /** The folders opened last that still exist, the latest first. */
  recentFolders(): Promise<readonly RecentFolder[]>
  /** Opens one of them. Fails if it is gone. */
  openRecent(id: string): Promise<ProjectInfo>
  readFile(path: string): Promise<string>
  /**
   * Writes a document. With a `base`, only if the file still reads that; false if it does not, or if
   * it is gone.
   */
  saveFile(path: string, content: string, base: string | null): Promise<boolean>
  /**
   * Asks where in the project to save `content`, the text of `path`, and writes it there. The draft
   * of `path` is dropped, and file mode moves on to the new file. Null if cancelled.
   */
  saveFileAs(path: string, content: string): Promise<OpenedFile | null>
  /** Creates an empty file; fails if it already exists. */
  createFile(path: string): Promise<void>
  /**
   * Moves a file within the open folder, with its draft, and makes the folders it goes to. Fails if
   * `to` exists, and if a text would become an image or the other way round.
   */
  renameFile(from: string, to: string): Promise<void>
  /** Moves a document or image to the system trash, where the user can restore it from. */
  trashFile(path: string): Promise<void>
  /** Shows the native menu of a listed file. Main reveals it and copies its path by itself. */
  showFileMenu(path: string): Promise<FileMenuChoice | null>
  /** Whether pages may load https images. Every window reloads if that is news, as with `setServer`. */
  setRemoteImages(allowed: boolean): Promise<void>
  /**
   * Searches the documents of the project, or the one file that is open, with the text in `open`
   * instead of what is on disk. Stops the last search of this window if that is still going.
   */
  /** Takes the texts of `open` for what is in those files. */
  searchProject(query: SearchQuery, open: readonly OpenText[]): Promise<SearchResults>
  /** The bytes of an image in the project, also when only one file of the folder is open. */
  readAsset(path: string): Promise<Uint8Array>
  /** Stores a new image in the open folder. Fails if the file exists. */
  writeAsset(path: string, bytes: Uint8Array): Promise<void>
  /**
   * Saves a page that stands on its own where the user picks, as it is or as a PDF, or shows the
   * print dialog for it. False if cancelled.
   */
  exportDocument(format: ExportFormat, html: string, title: string): Promise<boolean>
  /** Opens a web or mail address in the system's default program. */
  openExternal(url: string): Promise<void>
  loadDocState(ref: DocRef): Promise<Uint8Array | null>
  storeDocState(ref: DocRef, state: Uint8Array): Promise<void>
  /**
   * Signs in with an OAuth provider in the user's browser, through the chosen server. Resolves
   * with the one-time code the browser brought back and the PKCE verifier to redeem it with.
   */
  oauthSignIn(provider: string): Promise<OAuthCode>
  /** The server chosen in this app (an origin), or null before one is chosen. */
  getServer(): Promise<string | null>
  /** Chooses another server (null: none). Every window reloads, since the CSP follows the server. */
  setServer(url: string | null): Promise<void>
  /** This machine's key (public half), or null before one is generated or imported. */
  keyInfo(): Promise<KeyInfo | null>
  /** Makes this machine's key; fails if it already has one. */
  generateKey(): Promise<KeyInfo>
  /** Replaces this machine's key with one from a PEM file the user picks; null if cancelled. */
  importKey(): Promise<KeyInfo | null>
  /** Writes the private key to a file the user picks; false if cancelled. */
  exportKey(): Promise<boolean>
  /** Signs a login challenge for the chosen server. The private key never reaches the renderer. */
  signLogin(nonce: string): Promise<SignedLogin>
  /** Credentials are kept per server: these are the current server's. */
  loadCredentials(): Promise<Credentials | null>
  storeCredentials(credentials: Credentials): Promise<void>
  clearCredentials(): Promise<void>
  /** The languages to check spelling in, in every window; none turns checking off. */
  setSpellcheckLanguages(languages: readonly SpellcheckLanguage[]): Promise<void>
  /** The color themes of the VS Code extensions on this machine. */
  listInstalledThemes(): Promise<readonly InstalledTheme[]>
  /** One of them as the text of a VS Code theme that needs no other file. Fails if it is gone. */
  readInstalledTheme(id: string): Promise<string>
  /** What this window shows where the page has not drawn yet. */
  setBackground(color: string): Promise<void>
  /** Whether this window has a document to format, for the menus to offer it. */
  setFormatting(on: boolean): Promise<void>
  /** Returns an unsubscribe function. */
  onProjectChanged(listener: (change: ProjectChange) => void): () => void
  /** A recent folder was chosen in the menu bar. */
  onRecentChosen(listener: (id: string) => void): () => void
  onMenuCommand(listener: (command: MenuCommand) => void): () => void
}
