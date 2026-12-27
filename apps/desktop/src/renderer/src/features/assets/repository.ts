import { requireApi } from '@/server/repository'

export interface AssetRepository {
  read(path: string): Promise<Uint8Array>
  /** Stores a new image. Fails with EEXIST if there is a file at `path`. */
  write(path: string, bytes: Uint8Array): Promise<void>
  /** An address `<img>` can load the bytes from, until it is revoked. */
  publish(path: string, bytes: Uint8Array): string
  revoke(url: string): void
}

const NEEDS_APP = 'Images of a folder need the desktop app'

/** Chromium recognises raster images by their content, but not SVG. */
const typeOf = (path: string): string => (/\.svg$/i.test(path) ? 'image/svg+xml' : '')

export const assetRepository: AssetRepository = {
  read: (path) => requireApi(NEEDS_APP).readAsset(path),
  write: (path, bytes) => requireApi(NEEDS_APP).writeAsset(path, bytes),
  publish: (path, bytes) =>
    URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: typeOf(path) })),
  revoke: (url) => URL.revokeObjectURL(url),
}
