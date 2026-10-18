import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from 'node:crypto'
import type { KeyInfo } from '@co-write/shared'
import { loadBytes, storeBytes, type Cipher } from './storage'

/**
 * This machine's Ed25519 key. The private half never leaves the main process: it is kept
 * encrypted with the OS keychain, used to sign login challenges, and written out only when the
 * user exports it to a file they picked. Without a keychain it is kept the way SSH keeps keys:
 * a PEM file only its owner can read.
 */

/** Largest key file read on import; an Ed25519 PKCS#8 PEM is about 120 bytes. */
export const MAX_KEY_FILE_BYTES = 16 * 1024

export function generateKey(): KeyObject {
  return generateKeyPairSync('ed25519').privateKey
}

/** Reads an unencrypted PKCS#8 PEM; throws unless it is an Ed25519 private key. */
export function parsePrivateKey(pem: string): KeyObject {
  let key: KeyObject
  try {
    key = createPrivateKey({ key: pem, format: 'pem' })
  } catch {
    throw new Error('Not a private key in PEM format.')
  }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('co-write keys are Ed25519 keys.')
  return key
}

export function exportPrivateKey(key: KeyObject): string {
  return key.export({ format: 'pem', type: 'pkcs8' }).toString()
}

/** The public half and its fingerprint (`SHA256:<base64>` of the DER, as the server shows it). */
export function keyInfo(key: KeyObject): KeyInfo {
  const publicKey = createPublicKey(key)
  const der = publicKey.export({ format: 'der', type: 'spki' })
  return {
    publicKey: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    fingerprint: `SHA256:${createHash('sha256').update(der).digest('base64').replace(/=+$/, '')}`,
  }
}

/** The signature the server checks at sign-in: bound to its origin and a single-use nonce. */
export function signLogin(key: KeyObject, origin: string, nonce: string): string {
  return sign(null, Buffer.from(`co-write-login\n${origin}\n${nonce}`), key).toString('base64')
}

const PLAIN_PEM = '-----BEGIN'

export async function loadKey(file: string, cipher: Cipher): Promise<KeyObject | null> {
  const bytes = await loadBytes(file)
  if (!bytes) return null
  try {
    const text = new TextDecoder().decode(bytes)
    return parsePrivateKey(text.startsWith(PLAIN_PEM) ? text : cipher.decrypt(bytes))
  } catch {
    return null
  }
}

export async function storeKey(file: string, cipher: Cipher, key: KeyObject): Promise<void> {
  const pem = exportPrivateKey(key)
  // ponytail: no keychain → owner-only plain PEM, as ~/.ssh does; losing the key loses the account.
  const bytes = cipher.available ? cipher.encrypt(pem) : new TextEncoder().encode(pem)
  await storeBytes(file, bytes, 0o600)
}
