// Puts the spelling dictionaries that ship with co-write into resources/dictionaries. They come
// from the release of the Electron version in use, downloaded (cached, and checked against the
// checksums in the electron package) by the same helpers Electron installs itself with.
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// The same list as SPELLCHECK_LANGUAGES in packages/shared/src/ipc.ts.
const LANGUAGES = ['en-US', 'en-GB', 'pt-BR', 'es-ES', 'fr-FR', 'de-DE']

const target = resolve(import.meta.dirname, '../resources/dictionaries')
const stamp = join(target, '.electron-version')

const fromHere = createRequire(import.meta.url)
const fromElectron = createRequire(fromHere.resolve('electron/package.json'))
const { version } = fromHere('electron/package.json')
const load = (name) => import(pathToFileURL(fromElectron.resolve(name)).href)

if ((await readFile(stamp, 'utf8').catch(() => null)) === version) process.exit()

const { downloadArtifact } = await load('@electron/get')
const extract = await load('@electron-internal/extract-zip')
const zip = await downloadArtifact({
  version,
  artifactName: 'hunspell_dictionaries.zip',
  isGeneric: true,
  checksums: fromElectron('./checksums.json'),
})

const unpacked = await mkdtemp(join(tmpdir(), 'co-write-dictionaries-'))
try {
  await (extract.default ?? extract.extract)(zip, { dir: unpacked })
  const names = await readdir(unpacked)
  const wanted = LANGUAGES.map((language) => {
    const name = names.find((n) => new RegExp(`^${language}-\\d+-\\d+\\.bdic$`).test(n))
    if (!name) throw new Error(`Electron ${version} has no dictionary for ${language}`)
    return name
  })
  await rm(target, { recursive: true, force: true })
  await mkdir(target, { recursive: true })
  for (const name of [...wanted, 'LICENSE']) await cp(join(unpacked, name), join(target, name))
  await writeFile(stamp, version)
  console.log(`Dictionaries for Electron ${version}: ${wanted.join(', ')}`)
} finally {
  await rm(unpacked, { recursive: true, force: true })
}
