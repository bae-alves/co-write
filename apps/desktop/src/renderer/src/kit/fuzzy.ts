/** What a matched character is worth, and more if it is where someone would look first. */
const CHARACTER = 1
const IN_NAME = 2
const STARTS_PART = 8
const STARTS_WORD = 6
/** Next to the one before it, or else some way from it. */
const TOGETHER = 5
const GAP = -2
/** Only decides between equals. */
const PER_LENGTH = -0.01

export interface FuzzyMatch {
  readonly score: number
  /** Of the matched characters, in order. */
  readonly positions: readonly number[]
}

/** In lower case and without accents, one character for each. */
const fold = (text: string): string =>
  /^[ -~]*$/.test(text)
    ? text.toLowerCase()
    : text.replace(/[^]/g, (char) => char.normalize('NFD').charAt(0).toLowerCase().charAt(0))

function worth(text: string, at: number, nameStart: number): number {
  const before = text.charAt(at - 1)
  const starts =
    before === '' || before === '/'
      ? STARTS_PART
      : /[^\p{L}\p{N}]/u.test(before) || /\p{Ll}\p{Lu}/u.test(before + text.charAt(at))
        ? STARTS_WORD
        : 0
  return CHARACTER + starts + (at >= nameStart ? IN_NAME : 0)
}

/**
 * Finds the characters of `query` in `text`, in that order but not necessarily together, where they
 * score best: in the last part of a path, at the start of parts and words, and next to each other.
 * Null if they aren't all there.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const wanted = fold(query.replace(/\s+/g, ''))
  if (wanted === '') return { score: 0, positions: [] }
  const folded = fold(text)
  const nameStart = text.lastIndexOf('/') + 1

  /** For each position, the best score with the last character so far on it. */
  let scores: number[] = []
  /** For each character of the query and position: where the character before it is, then. */
  const previous: number[][] = []
  for (let i = 0; i < wanted.length; i++) {
    const next: number[] = []
    const cameFrom: number[] = []
    let apart = i === 0 ? 0 : -Infinity
    let apartAt = -1
    for (let at = folded.indexOf(wanted.charAt(i)), seen = 0; at >= 0;) {
      for (; i > 0 && seen < at - 1; seen++) {
        const score = (scores[seen] ?? -Infinity) + GAP
        if (score > apart) [apart, apartAt] = [score, seen]
      }
      const together = (scores[at - 1] ?? -Infinity) + TOGETHER
      const best = Math.max(together, apart)
      if (best > -Infinity) {
        next[at] = best + worth(text, at, nameStart)
        cameFrom[at] = together >= apart ? at - 1 : apartAt
      }
      at = folded.indexOf(wanted.charAt(i), at + 1)
    }
    if (next.length === 0) return null
    scores = next
    previous.push(cameFrom)
  }

  let last = -1
  scores.forEach((score, at) => {
    if (last < 0 || score > scores[last]!) last = at
  })
  const positions = [last]
  for (let i = wanted.length - 1; i > 0; i--) positions.unshift(previous[i]![positions[0]!]!)
  return { score: scores[last]! + text.length * PER_LENGTH, positions }
}
