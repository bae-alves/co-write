import { requireApi } from '@/server/repository'

export interface AssetRepository {
  read(path: string): Promise<Uint8Array>
  /** An address `<img>` can load the bytes from, until it is revoked. */
  publish(path: string, bytes: Uint8Array): string
  revoke(url: string): void
}

/** Chromium recognises raster images by their content, but not SVG. */
const typeOf = (path: string): string => (/\.svg$/i.test(path) ? 'image/svg+xml' : '')

export const assetRepository: AssetRepository = {
  read: (path) => requireApi('Images of a folder need the desktop app').readAsset(path),
  publish: (path, bytes) =>
    URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: typeOf(path) })),
  revoke: (url) => URL.revokeObjectURL(url),
}
