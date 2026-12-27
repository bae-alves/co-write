import { requireApi } from '@/server/repository'

export interface AssetRepository {
  read(path: string): Promise<Uint8Array>
  /** Stores a new image. Fails with EEXIST if there is a file at `path`. */
  write(path: string, bytes: Uint8Array): Promise<void>
  /** An address `<img>` can load the bytes from, until it is revoked. */
  publish(path: string, bytes: Uint8Array): string
  revoke(url: string): void
  /** An address that holds the bytes itself. */
  embed(path: string, bytes: Uint8Array): Promise<string>
}

const NEEDS_APP = 'Images of a folder need the desktop app'

const TYPES: Readonly<Record<string, string>> = { svg: 'svg+xml', jpg: 'jpeg', ico: 'x-icon' }
const typeOf = (path: string): string => {
  const extension = path.split('.').at(-1)!.toLowerCase()
  return `image/${TYPES[extension] ?? extension}`
}
const toBlob = (path: string, bytes: Uint8Array) =>
  new Blob([new Uint8Array(bytes)], { type: typeOf(path) })

export const assetRepository: AssetRepository = {
  read: (path) => requireApi(NEEDS_APP).readAsset(path),
  write: (path, bytes) => requireApi(NEEDS_APP).writeAsset(path, bytes),
  publish: (path, bytes) => URL.createObjectURL(toBlob(path, bytes)),
  revoke: (url) => URL.revokeObjectURL(url),
  embed: (path, bytes) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error!)
      reader.readAsDataURL(toBlob(path, bytes))
    }),
}
