import { MAX_ASSET_BYTES } from '@co-write/shared'
import { localPath, useDocument } from '@/features/document/model'
import { formatBytes } from '@/kit/bytes'
import { remoteMessage } from '@/kit/errors'
import { imageFileName } from '@/kit/image-name'
import { resolvePath } from '@/kit/links'
import { schedule, type Schedule } from '@/kit/schedule'
import { useAssets, type Asset } from './model'
import { assetRepository, type AssetRepository } from './repository'

export interface AssetDeps {
  readonly model: typeof useAssets
  readonly repository: AssetRepository
  /** How many bytes of images nobody shows are kept, in case they come back. */
  readonly idleBytes: number
  /** The open local file; null for shared documents. */
  readonly openPath: () => string | null
  readonly now: () => Date
  readonly schedule: Schedule
}

interface Entry {
  /** Views showing the image. */
  users: number
  /** The newest read under way; answers of older ones don't count. */
  read: object | null
}

const NOTICE_MS = 8_000
/** Next to the document. */
const FOLDER = 'assets'

/** Images of the open folder, loaded when a view shows them and followed as they change. */
export function createAssetIntents({
  model,
  repository,
  idleBytes,
  openPath,
  now,
  schedule,
}: AssetDeps) {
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
    model.getState().go({ ...model.getState().state, images })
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

  let cancelNotice: (() => void) | null = null
  const setNotice = (notice: string | null) =>
    model.getState().go({ ...model.getState().state, notice })
  const say = (notice: string) => {
    cancelNotice?.()
    setNotice(notice)
    cancelNotice = schedule(() => {
      cancelNotice = null
      setNotice(null)
    }, NOTICE_MS)
  }

  /** Stores `file` in the folder `from` is in. Resolves to its path from there. */
  const store = async (file: File, from: string): Promise<string> => {
    if (file.size > MAX_ASSET_BYTES) {
      throw new Error(`it is larger than ${formatBytes(MAX_ASSET_BYTES)}`)
    }
    const name = imageFileName(file, now())
    if (!name) throw new Error('it is not an image')
    const bytes = new Uint8Array(await file.arrayBuffer())
    for (let copy = 1; ; copy++) {
      const free = copy === 1 ? name : name.replace(/(?=\.\w+$)/, `-${copy}`)
      try {
        await repository.write(resolvePath(`${FOLDER}/${free}`, from)!, bytes)
        return `${FOLDER}/${free}`
      } catch (error) {
        if (!/\bEEXIST\b/.test(remoteMessage(error)) || copy === 100) throw error
      }
    }
  }

  return {
    /**
     * Stores pasted or dropped images next to the open document. Resolves to the Markdown that
     * shows them, or to null if there is none; then the notice says why.
     */
    async add(files: readonly File[]): Promise<string | null> {
      const from = openPath()
      if (from === null) {
        say("Images in shared documents aren't stored on the server yet.")
        return null
      }
      const added: string[] = []
      for (const file of files) {
        try {
          added.push(`![](${await store(file, from)})`)
        } catch (error) {
          say(`${file.name || 'The image'} was not added: ${remoteMessage(error)}`)
        }
      }
      return added.length > 0 ? added.join('\n') : null
    },

    /** The image at `path` as an address that holds it, for an export; null if it can't be read. */
    async embed(path: string): Promise<string | null> {
      const bytes = await repository.read(path).catch(() => null)
      return bytes && repository.embed(path, bytes)
    },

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
  openPath: () => localPath(useDocument.getState().state),
  now: () => new Date(),
  schedule,
})
