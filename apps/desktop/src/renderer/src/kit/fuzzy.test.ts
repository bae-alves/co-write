import { describe, expect, it } from 'vitest'
import { fuzzyMatch } from './fuzzy'

const score = (query: string, text: string) => fuzzyMatch(query, text)?.score ?? -Infinity
/** The matched characters in brackets. */
const marked = (query: string, text: string) => {
  const match = fuzzyMatch(query, text)
  return match && [...text].map((c, i) => (match.positions.includes(i) ? `[${c}]` : c)).join('')
}

describe('fuzzyMatch', () => {
  it('finds the characters in their order, in any case, and nothing else', () => {
    expect(marked('RDM', 'docs/readme.md')).toBe('docs/[r]ea[d][m]e.md')
    expect(fuzzyMatch('mdr', 'readme.md')).toBeNull()
    expect(fuzzyMatch('readmee', 'readme.md')).toBeNull()
    expect(fuzzyMatch('a', '')).toBeNull()
  })

  it('matches everything without a query', () => {
    expect(fuzzyMatch('', 'a.md')).toEqual({ score: 0, positions: [] })
    expect(fuzzyMatch('  ', 'a.md')).toEqual({ score: 0, positions: [] })
  })

  it('does not mind spaces or accents', () => {
    expect(marked('meet notes', 'Meeting-notes.md')).toBe('[M][e][e][t]ing-[n][o][t][e][s].md')
    expect(marked('ola', 'Olá.md')).toBe('[O][l][á].md')
    expect(marked('olá', 'OLA.md')).toBe('[O][L][A].md')
    expect(fuzzyMatch('ola', 'Ola\u0301.md')).toMatchObject({ positions: [0, 1, 2] })
  })

  it.each([
    ['the file name over its folder', 'not', 'other/notes.md', 'notes/other.md'],
    ['starts of parts over the middle', 'dn', 'daily/notes.md', 'adnexa.md'],
    ['starts of words over the middle', 'mn', 'meeting-notes.md', 'column.md'],
    ['camelCase starts too', 'mn', 'meetingNotes.md', 'meetingnotes.md'],
    ['what is together over what is spread', 'road', 'roadmap.md', 'random-old-adding.md'],
    ['the shorter of two alike', 'readme', 'readme.md', 'readme-old.md'],
    ['a file name over the same as a folder', 'plan', 'x/plan.md', 'plan/x.md'],
  ])('prefers %s', (_name, query, better, worse) => {
    expect(score(query, better)).toBeGreaterThan(score(query, worse))
  })

  it('takes the first of two places that are as good', () => {
    expect(marked('a', 'xaxa')).toBe('x[a]xa')
  })

  it('marks the best place, not the first', () => {
    expect(marked('notes', 'n/o/t/e/s/notes.md')).toBe('n/o/t/e/s/[n][o][t][e][s].md')
    expect(marked('ab', 'a/xb/ab.md')).toBe('a/xb/[a][b].md')
  })

  it('finds the best of all ways to match, on every short text', () => {
    const letters = ['a', 'b', '/', 'B']
    const texts = Array.from({ length: 4 ** 6 }, (_, n) =>
      Array.from({ length: 6 }, (_, i) => letters[Math.floor(n / 4 ** i) % 4]).join(''),
    )
    for (const text of texts.filter((_, i) => i % 3 === 0)) {
      for (const query of ['ab', 'ba', 'abb']) {
        const match = fuzzyMatch(query, text)
        const lower = text.toLowerCase()
        // Every way to match, scored by asking for exactly those characters.
        const ways = (from: number, left: string): number[][] =>
          left === ''
            ? [[]]
            : [...lower].flatMap((c, i) =>
                i >= from && c === left[0] ? ways(i + 1, left.slice(1)).map((r) => [i, ...r]) : [],
              )
        const all = ways(0, query)
        expect(match === null, text).toBe(all.length === 0)
        if (!match) continue
        expect(all).toContainEqual(match.positions)
        const only = (positions: number[]) =>
          score(
            query,
            [...text]
              .map((c, i) => (/[/]/.test(c) || positions.includes(i) ? c : keep(c)))
              .join(''),
          )
        expect(match.score, text).toBeCloseTo(Math.max(...all.map(only)), 6)
      }
    }
  })

  it('is quick enough for every key pressed in a big folder', () => {
    const paths = Array.from(
      { length: 5000 },
      (_, i) => `docs/section-${i % 70}/some-longer-name-${i}.md`,
    )
    const start = performance.now()
    for (const path of paths) fuzzyMatch('sectlongname', path)
    // CI measures coverage meanwhile, which makes this a few times slower.
    expect(performance.now() - start).toBeLessThan(import.meta.env['CI'] ? 3000 : 500)
  })
})

/** A character of the same class that no query asks for. */
const keep = (c: string) => (c === c.toUpperCase() ? 'X' : 'x')
