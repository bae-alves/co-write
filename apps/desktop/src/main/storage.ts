import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CredentialsSchema, ServerUrlSchema, type Credentials, type DocRef } from '@co-write/shared'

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

export async function removeFile(file: string): Promise<void> {
  await rm(file, { force: true })
}

/** The chosen server, kept as `{ "url": origin }`; null when none was chosen or the file is unreadable. */
export async function loadServer(file: string): Promise<string | null> {
  const bytes = await loadBytes(file)
  if (!bytes) return null
  try {
    const parsed = ServerUrlSchema.safeParse(JSON.parse(new TextDecoder().decode(bytes)).url)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export async function storeServer(file: string, url: string | null): Promise<void> {
  if (url === null) return removeFile(file)
  await storeBytes(file, new TextEncoder().encode(JSON.stringify({ url })))
}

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
