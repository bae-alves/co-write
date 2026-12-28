import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SPELLCHECK_LANGUAGES } from '@co-write/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { keepSpellcheckOffline, seedDictionaries } from './spellcheck'

let base: string
let from: string
let to: string

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'co-write-spell-'))
  from = join(base, 'bundled')
  to = join(base, 'user-data', 'Dictionaries')
  await mkdir(from)
  await writeFile(join(from, 'en-US-10-1.bdic'), 'english')
  await writeFile(join(from, 'pt-BR-3-0.bdic'), 'português')
  await writeFile(join(from, 'LICENSE'), 'licence')
})

afterEach(() => rm(base, { recursive: true, force: true }))

describe('seedDictionaries', () => {
  it('puts the bundled dictionaries where Chromium looks for them', async () => {
    await seedDictionaries(from, to)
    expect((await readdir(to)).sort()).toEqual(['en-US-10-1.bdic', 'pt-BR-3-0.bdic'])
    expect(await readFile(join(to, 'pt-BR-3-0.bdic'), 'utf8')).toBe('português')
  })

  it('never overwrites a dictionary that is already there', async () => {
    await mkdir(to, { recursive: true })
    await writeFile(join(to, 'en-US-10-1.bdic'), 'already here')
    await seedDictionaries(from, to)
    expect(await readFile(join(to, 'en-US-10-1.bdic'), 'utf8')).toBe('already here')
    expect(await readdir(to)).toHaveLength(2)
  })

  it('leaves no half-written files behind when two launches seed at once', async () => {
    await Promise.all([seedDictionaries(from, to), seedDictionaries(from, to)])
    expect((await readdir(to)).sort()).toEqual(['en-US-10-1.bdic', 'pt-BR-3-0.bdic'])
    expect(await readFile(join(to, 'en-US-10-1.bdic'), 'utf8')).toBe('english')
  })

  it('carries on without spelling when no dictionaries are bundled', async () => {
    await expect(seedDictionaries(join(base, 'missing'), to)).resolves.toBeUndefined()
  })
})

describe('the bundled dictionaries', () => {
  it('are fetched for every language the settings offer', async () => {
    const script = await readFile(join(import.meta.dirname, '../../scripts/fetch-dictionaries.mjs'))
    const list = /LANGUAGES = \[(.*?)\]/.exec(script.toString())?.[1]
    expect(list?.match(/[\w-]+/g)).toEqual([...SPELLCHECK_LANGUAGES])
  })
})

describe('keepSpellcheckOffline', () => {
  it('points downloads at this machine before any language is chosen', () => {
    const calls: [string, unknown][] = []
    keepSpellcheckOffline({
      setSpellCheckerDictionaryDownloadURL: (url: string) => void calls.push(['url', url]),
      setSpellCheckerLanguages: (languages: string[]) => void calls.push(['languages', languages]),
    })
    expect(calls.map(([name]) => name)).toEqual(['url', 'languages'])
    expect(new URL(calls[0]![1] as string).hostname).toBe('127.0.0.1')
    expect(calls[1]![1]).toEqual([]) // not the system's language, which Electron starts with
  })
})
