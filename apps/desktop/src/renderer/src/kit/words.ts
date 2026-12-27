const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

/** How many words `text` has, in any script; punctuation and Markdown markup are not words. */
export function countWords(text: string): number {
  let words = 0
  for (const segment of segmenter.segment(text)) if (segment.isWordLike) words++
  return words
}
