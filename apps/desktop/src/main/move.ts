import { link, open, rename, rm, unlink } from 'node:fs/promises'

/** How drives without hard links refuse one (FAT, some network shares). */
const NO_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS'])

/**
 * Gives the file `from` the path `to`, on the same drive. Fails with EEXIST if there is something
 * at `to` already: `rename` alone would replace it.
 */
export async function moveFile(from: string, to: string, hardLink = link): Promise<void> {
  try {
    await hardLink(from, to)
  } catch (error) {
    if (!NO_LINKS.has((error as NodeJS.ErrnoException).code ?? '')) throw error
    // Claims the name, or fails if it is taken. What gets replaced then is this empty file.
    await (await open(to, 'wx')).close()
    return rename(from, to).catch(async (cause: unknown) => {
      await rm(to)
      throw cause
    })
  }
  await unlink(from).catch(async (cause: NodeJS.ErrnoException) => {
    if (cause.code === 'ENOENT') return // someone else did it: `to` is the only one left
    await unlink(to)
    throw cause
  })
}
