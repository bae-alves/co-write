/**
 * PlantUML draws most errors instead of reporting them. What went wrong, if a drawing with these
 * texts is such a picture, or else null.
 */
export function plantUmlError(texts: readonly string[]): string | null {
  const [title = '', place = ''] = texts
  const [, line] = /^\[From textarea \(line (\d+)\) \]$/.exec(place) ?? []
  if (title.startsWith('PlantUML version ') && line) return `Line ${line}: ${texts.at(-1)}`
  if (title === 'An error has occurred!') return 'PlantUML failed to draw this diagram.'
  return title === 'Diagram not supported by this release of PlantUML' ? title : null
}
