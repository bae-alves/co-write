import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, link, mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Session } from 'electron'

/**
 * Chromium fetches missing dictionaries from a Google server. Nothing listens here, so a language
 * without a bundled dictionary simply isn't checked.
 */
const NOWHERE = 'http://127.0.0.1:9/'

/**
 * Copies the bundled dictionaries to where Chromium looks for them (`<userData>/Dictionaries`),
 * leaving the ones already there alone. Without bundled ones (a development build that never ran
 * `pnpm dictionaries`) there is just no spelling.
 */
export async function seedDictionaries(from: string, to: string): Promise<void> {
  const bundled = (await readdir(from).catch(() => [])).filter((name) => name.endsWith('.bdic'))
  if (bundled.length === 0) return
  await mkdir(to, { recursive: true })
  const present = new Set(await readdir(to))
  for (const name of bundled.filter((name) => !present.has(name))) {
    // Linking a finished copy into place: never half a file, never over an existing one.
    const temp = join(to, `${name}.${randomUUID()}.tmp`)
    await copyFile(join(from, name), temp, constants.COPYFILE_EXCL)
    await link(temp, join(to, name)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
    await rm(temp)
  }
}

/**
 * Call before the first window opens: Electron starts out with the system's language and would
 * download its dictionary. The renderer then picks languages from the settings.
 */
export function keepSpellcheckOffline(
  session: Pick<Session, 'setSpellCheckerDictionaryDownloadURL' | 'setSpellCheckerLanguages'>,
): void {
  session.setSpellCheckerDictionaryDownloadURL(NOWHERE)
  session.setSpellCheckerLanguages([])
}
