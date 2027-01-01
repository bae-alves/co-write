import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CredentialsSchema, ServerUrlSchema, type Credentials, type DocRef } from '@co-write/shared'
import { z } from 'zod'

/**
 * Where a document's Yjs state lives on disk. Local files are keyed by project root + path, so
 * the same relative path in two projects never collides; server documents by their id.
 */
export function docStateFile(dir: string, ref: DocRef, projectRoot: string | null): string {
  const key =
    ref.kind === 'remote'
      ? `remote-${ref.docId}`
      : `local-${createHash('sha256')
          .update(`${projectRoot ?? ''}\0${ref.path}`)
          .digest('hex')}`
  return join(dir, `${key}.ystate`)
}

const notFound = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT'

export async function loadBytes(file: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(file))
  } catch (error) {
    if (notFound(error)) return null
    throw error
  }
}

export async function storeBytes(file: string, bytes: Uint8Array, mode?: number): Promise<void> {
  await mkdir(join(file, '..'), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  await writeFile(temp, bytes, { mode })
  await rename(temp, file)
}

/** `from` becomes `to`, whatever was there. Without `from`, `to` is gone too. */
export async function moveBytes(from: string, to: string): Promise<void> {
  await removeFile(to)
  await rename(from, to).catch((error: unknown) => {
    if (!notFound(error)) throw error
  })
}

export async function removeFile(file: string): Promise<void> {
  await rm(file, { force: true })
}

/** What any use of the app leaves in its folder. Every release so far has the first at each start. */
const TRACES = ['Dictionaries', 'doc-state', 'recent.json', 'server.json']

/**
 * Whether the app has been used before this start. Answers at once, because it has to be asked before
 * the app is ready: Chromium makes the first of the traces as soon as there is a session.
 */
export const usedBefore = (userDataDir: string): boolean =>
  TRACES.some((name) => existsSync(join(userDataDir, name)))

/** A small JSON file; null if it is missing or doesn't hold what `schema` says. */
async function loadJson<T>(file: string, schema: z.ZodType<T>): Promise<T | null> {
  const bytes = await loadBytes(file)
  if (!bytes) return null
  try {
    return schema.safeParse(JSON.parse(new TextDecoder().decode(bytes))).data ?? null
  } catch {
    return null
  }
}

const storeJson = (file: string, value: unknown): Promise<void> =>
  storeBytes(file, new TextEncoder().encode(JSON.stringify(value)))

const ServerFileSchema = z.object({ url: ServerUrlSchema })

/** The chosen server; null when none was chosen or the file is unreadable. */
export const loadServer = async (file: string): Promise<string | null> =>
  (await loadJson(file, ServerFileSchema))?.url ?? null

export async function storeServer(file: string, url: string | null): Promise<void> {
  if (url === null) return removeFile(file)
  await storeJson(file, { url })
}

const RemoteImagesFileSchema = z.object({ allowed: z.boolean() })

/** Main's copy of the setting, which the first page's CSP already needs. */
export const loadRemoteImages = async (file: string): Promise<boolean> =>
  (await loadJson(file, RemoteImagesFileSchema))?.allowed ?? false

export const storeRemoteImages = (file: string, allowed: boolean): Promise<void> =>
  storeJson(file, { allowed })

const RecentFileSchema = z.object({ folders: z.array(z.string()) })

/** Absolute paths, the last opened first. */
export const loadRecentFolders = async (file: string): Promise<readonly string[]> =>
  (await loadJson(file, RecentFileSchema))?.folders ?? []

export const storeRecentFolders = (file: string, folders: readonly string[]): Promise<void> =>
  storeJson(file, { folders })

/** Each server's session lives in its own file, so switching servers never mixes them up. */
export function credentialsFile(dir: string, server: string): string {
  return join(
    dir,
    `credentials-${createHash('sha256').update(server).digest('hex').slice(0, 16)}.bin`,
  )
}

/** Encrypts with the OS keychain (Electron `safeStorage`) when available. */
export interface Cipher {
  readonly available: boolean
  encrypt(plain: string): Uint8Array
  decrypt(bytes: Uint8Array): string
}

export async function loadCredentials(file: string, cipher: Cipher): Promise<Credentials | null> {
  if (!cipher.available) return null
  const bytes = await loadBytes(file)
  if (!bytes) return null
  try {
    const parsed = CredentialsSchema.safeParse(JSON.parse(cipher.decrypt(bytes)))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export async function storeCredentials(
  file: string,
  cipher: Cipher,
  credentials: Credentials,
): Promise<void> {
  // Without an OS keychain the token stays in memory only; never write it in plain text.
  if (!cipher.available) return
  await storeBytes(file, cipher.encrypt(JSON.stringify(credentials)))
}
