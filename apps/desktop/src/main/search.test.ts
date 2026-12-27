import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { SearchQuery, SearchResults } from '@co-write/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { checkQuery, runSearch, searchFiles } from './search'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'co-write-search-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const literal = (text: string, options: Partial<SearchQuery> = {}): SearchQuery => ({
  text,
  regex: false,
  caseSensitive: false,
  wholeWord: false,
  ...options,
})

/** What a search for `query` finds in one file with this text. */
async function matches(text: string, query: SearchQuery) {
  await writeFile(join(root, 'a.md'), text)
  const [found] = searchFiles({ root, paths: ['a.md'], query, open: [] })
  return found && 'matches' in found ? found.matches : []
}
const at = async (text: string, query: SearchQuery) =>
  (await matches(text, query)).map(({ line, col, length }) => [line, col, length])

describe('searching text', () => {
  it('finds every place, by line and column', async () => {
    expect(await at('one two one\n\nOne', literal('one'))).toEqual([
      [1, 1, 3],
      [1, 9, 3],
      [3, 1, 3],
    ])
    expect(await at('nothing here', literal('one'))).toEqual([])
  })

  it('counts lines as the editor does, whatever ends them', async () => {
    expect(await at('x\r\nx\rx\nx', literal('x'))).toEqual([
      [1, 1, 1],
      [2, 1, 1],
      [3, 1, 1],
      [4, 1, 1],
    ])
  })

  it('takes the text literally unless told otherwise', async () => {
    expect(await at('a.b axb (a|b)', literal('a.b'))).toEqual([[1, 1, 3]])
    expect(await at('a.b axb (a|b)', literal('(a|b)'))).toEqual([[1, 9, 5]])
    expect(await at(String.raw`\n $x$ [^1]/* {2,}-`, literal('[^1]/* {2,}-'))).toEqual([[1, 8, 12]])
    expect(await at('a.b axb (a|b)', literal('a.b', { regex: true }))).toEqual([
      [1, 1, 3],
      [1, 5, 3],
      [1, 10, 3],
    ])
  })

  it('minds case only when asked to, also beyond ASCII', async () => {
    expect(await at('Olá OLÁ olá', literal('olá'))).toHaveLength(3)
    expect(await at('Olá OLÁ olá', literal('olá', { caseSensitive: true }))).toEqual([[1, 9, 3]])
  })

  it('finds whole words, also with letters beyond ASCII', async () => {
    const whole = { wholeWord: true }
    expect(await at('cat concat cats cat, a_cat', literal('cat', whole))).toEqual([
      [1, 1, 3],
      [1, 17, 3],
    ])
    expect(await at('ação ações ação', literal('ação', whole))).toHaveLength(2)
    expect(await at('nação', literal('ação', whole))).toEqual([])
    expect(await at('maçã, ímã', literal('maç', whole))).toEqual([])
    expect(await at('maçã, ímã', literal('mã', whole))).toEqual([])
    expect(await at('cat dog cats', literal('cat|dogs?', { ...whole, regex: true }))).toEqual([
      [1, 1, 3],
      [1, 5, 3],
    ])
  })

  it('knows where a line starts and ends, and skips matches of nothing', async () => {
    expect(await at('# a\nb # c', literal('^#+', { regex: true }))).toEqual([[1, 1, 1]])
    expect(await at('aXa', literal('x*', { regex: true }))).toEqual([[1, 2, 1]])
  })

  it('shows the text around, and cuts long lines', async () => {
    expect(await matches('    some words here', literal('words'))).toMatchObject([
      { before: 'some ', match: 'words', after: ' here' },
    ])
    const [found] = await matches(
      `${'b'.repeat(500)}😀${'x'.repeat(400)}${'a'.repeat(500)}`,
      literal('x+', { regex: true }),
    )
    expect(found!.length).toBe(400)
    expect(found!.before).toMatch(/^…b+😀$/)
    expect(found!.match).toMatch(/^x+…$/)
    for (const part of [found!.before, found!.match, found!.after]) {
      expect(part.length).toBeLessThan(220)
      expect(part).not.toMatch(/\p{Surrogate}/u) // half a character
    }
  })

  it('does not cut characters in half', async () => {
    for (const shift of ['', 'x']) {
      const line = `${shift}${'😀'.repeat(200)}${shift}`
      const [found] = await matches(`${line}y${line}`, literal('y'))
      const [long] = await matches(line, literal('.+', { regex: true }))
      for (const part of [found!.before, found!.after, long!.match])
        expect(part).not.toMatch(/\p{Surrogate}/u)
    }
  })

  it('says what is wrong with an expression', () => {
    expect(() => checkQuery(literal('(', { regex: true }))).toThrow(
      'Not a regular expression: Unterminated group',
    )
    // It must be one by itself, not only with what is put around it.
    expect(() => checkQuery(literal('a)(b', { regex: true, wholeWord: true }))).toThrow(
      'Not a regular expression',
    )
    checkQuery(literal('('))
    checkQuery(literal('(a)', { regex: true }))
  })
})

describe('searching files', () => {
  const search = (
    paths: string[],
    query: SearchQuery,
    open: Parameters<typeof searchFiles>[0]['open'] = [],
  ) => [...searchFiles({ root, paths, query, open })]
  const paths = (found: ReturnType<typeof search>) =>
    found.map((item) => ('path' in item ? item.path : 'truncated'))

  it('goes through the files in order and skips those it can’t read', async () => {
    await mkdir(join(root, 'docs'))
    await writeFile(join(root, 'docs/b.md'), 'x')
    await writeFile(join(root, 'a.md'), 'x')
    await writeFile(join(root, 'c.md'), 'y')
    expect(paths(search(['docs/b.md', 'gone.md', 'docs', 'c.md', 'a.md'], literal('x')))).toEqual([
      'docs/b.md',
      'a.md',
    ])
  })

  it('searches open documents as they are on screen', async () => {
    await writeFile(join(root, 'a.md'), 'saved')
    await writeFile(join(root, 'b.md'), 'saved')
    await writeFile(join(root, 'c.md'), 'saved')
    const a = { path: 'a.md', content: 'typed' }
    const c = { path: 'c.md', content: '' }
    const all = ['a.md', 'b.md', 'c.md']
    expect(paths(search(all, literal('typed'), [a, c]))).toEqual(['a.md'])
    expect(paths(search(all, literal('saved'), [a, c]))).toEqual(['b.md'])
    expect(search(['b.md'], literal('typed'), [a])).toEqual([]) // it is no file of the project
  })

  it('stops at 200 matches per file, and says so', async () => {
    await writeFile(join(root, 'a.md'), 'x '.repeat(201))
    await writeFile(join(root, 'b.md'), 'x '.repeat(200))
    const [a, note, b, ...more] = search(['a.md', 'b.md'], literal('x'))
    expect(a).toMatchObject({ path: 'a.md' })
    expect(a && 'matches' in a && a.matches.length).toBe(200)
    expect(note).toEqual({ truncated: true })
    expect(b && 'matches' in b && b.matches.length).toBe(200)
    expect(more).toEqual([])
  })

  it('stops at 2,000 matches altogether', async () => {
    const names = Array.from({ length: 16 }, (_, i) => `${i}.md`)
    for (const name of names) await writeFile(join(root, name), 'x\n'.repeat(150))
    const found = search(names, literal('x'))
    const counts = found.map((item) => ('matches' in item ? item.matches.length : 0))
    expect(counts.reduce((a, b) => a + b)).toBe(2000)
    expect(found.filter((item) => 'truncated' in item)).toHaveLength(1)
    expect(found.at(-1)).toEqual({ truncated: true })
    expect(search(names.slice(0, 13), literal('x')).at(-1)).toMatchObject({ path: '12.md' })
  })

  it('leaves out files that are too large to open', async () => {
    await writeFile(join(root, 'big.md'), 'x'.repeat(10 * 1024 * 1024 + 1))
    expect(search(['big.md'], literal('x{5}', { regex: true }))).toEqual([])
  })
})

describe('running a search in a worker', () => {
  const worker = (code: string) =>
    new Worker(`const { parentPort: port } = require('node:worker_threads');${code}`, {
      eval: true,
    })
  const file = (path: string) => `port.postMessage({ path: '${path}', matches: [] });`
  const never = new AbortController().signal
  const gone = (thread: Worker) => new Promise((resolve) => thread.once('exit', resolve))

  it('collects what it finds', async () => {
    expect(await runSearch(worker(file('a') + file('b')), never)).toEqual<SearchResults>({
      files: [
        { path: 'a', matches: [] },
        { path: 'b', matches: [] },
      ],
      truncated: false,
    })
    const cut = await runSearch(worker(`${file('a')} port.postMessage({ truncated: true })`), never)
    expect(cut).toMatchObject({ files: [{ path: 'a' }], truncated: true })
  })

  it('stops an expression that never ends, and keeps what was found before it', async () => {
    const thread = worker(`${file('a')} /^(a+)+$/.test('a'.repeat(60) + 'b')`)
    const exit = gone(thread)
    const started = performance.now()
    expect(await runSearch(thread, never, 400)).toEqual({
      files: [{ path: 'a', matches: [] }],
      truncated: true,
    })
    expect(performance.now() - started).toBeLessThan(1500)
    await exit
  })

  it('stops when nobody wants to know any more', async () => {
    const abort = new AbortController()
    const thread = worker('setInterval(() => {}, 1000)')
    const exit = gone(thread)
    const results = runSearch(thread, abort.signal)
    abort.abort()
    expect(await results).toEqual({ files: [], truncated: true })
    await exit
  })

  it('fails if the worker does', async () => {
    await expect(runSearch(worker(`throw new Error('broken')`), never)).rejects.toThrow('broken')
  })
})
