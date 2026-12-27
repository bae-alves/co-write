import { remoteMessage } from '@/kit/errors'
import { useAssets, type Asset } from './model'
import { assetRepository, type AssetRepository } from './repository'

export interface AssetDeps {
  readonly model: typeof useAssets
  readonly repository: AssetRepository
  /** How many bytes of images nobody shows are kept, in case they come back. */
  readonly idleBytes: number
}

interface Entry {
  /** Views showing the image. */
  users: number
  /** The newest read under way; answers of older ones don't count. */
  read: object | null
}

/** Images of the open folder, loaded when a view shows them and followed as they change. */
export function createAssetIntents({ model, repository, idleBytes }: AssetDeps) {
  const entries = new Map<string, Entry>()
  /** Images without users, the one idle longest first. */
  const idle = new Set<string>()

  const imageAt = (path: string) => model.getState().state.images.get(path)
  const put = (path: string, asset: Asset | null) => {
    const before = imageAt(path)
    if (before?.status === 'ready') repository.revoke(before.url)
    const images = new Map(model.getState().state.images)
    if (asset) images.set(path, asset)
    else images.delete(path)
    model.getState().go({ tag: 'ready', images })
  }

  const forget = (path: string) => {
    entries.delete(path)
    idle.delete(path)
    put(path, null)
  }

  let trimming = false
  /**
   * Forgets idle images that failed, and the oldest ones beyond the cap. Not at once: a view that
   * moves on the page is replaced by a new one, which wants the image the old one just let go.
   */
  const trimSoon = () => {
    if (trimming) return
    trimming = true
    queueMicrotask(trim)
  }
  const trim = () => {
    trimming = false
    const sizes = new Map<string, number>()
    for (const path of idle) {
      const asset = imageAt(path)
      if (asset?.status === 'failed') forget(path)
      if (asset?.status === 'ready') sizes.set(path, asset.bytes)
    }
    let total = [...sizes.values()].reduce((sum, bytes) => sum + bytes, 0)
    for (const [path, bytes] of sizes) {
      if (total <= idleBytes) return
      total -= bytes
      forget(path)
    }
  }

  const load = async (path: string, entry: Entry) => {
    const read = {}
    entry.read = read
    const result = await repository.read(path).catch((error: unknown) => remoteMessage(error))
    if (entry.read !== read || entries.get(path) !== entry) return
    put(
      path,
      typeof result === 'string'
        ? { status: 'failed', reason: result }
        : { status: 'ready', url: repository.publish(path, result), bytes: result.byteLength },
    )
    trimSoon()
  }

  return {
    /** A view shows the image at `path`. Returns the function to call when it no longer does. */
    retain(path: string): () => void {
      let entry = entries.get(path)
      if (!entry) {
        entry = { users: 0, read: null }
        entries.set(path, entry)
        put(path, { status: 'loading' })
        void load(path, entry)
      }
      const mine = entry
      mine.users++
      idle.delete(path)
      let released = false
      return () => {
        if (released) return
        released = true
        if (--mine.users > 0 || entries.get(path) !== mine) return
        idle.add(path)
        trimSoon()
      }
    },

    /** A file of the folder changed. The old image stays until the new one is there. */
    changed(path: string): void {
      const entry = entries.get(path)
      if (!entry) return
      if (entry.users === 0) forget(path)
      else void load(path, entry)
    },

    /** Another folder was opened. */
    clear(): void {
      for (const path of [...entries.keys()]) forget(path)
    },
  }
}

export const assetIntents = createAssetIntents({
  model: useAssets,
  repository: assetRepository,
  idleBytes: 64 * 1024 * 1024,
})
