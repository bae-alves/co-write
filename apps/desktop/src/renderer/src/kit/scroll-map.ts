/** Where the preview shows the start of a source line, in pixels from its top. */
export interface Anchor {
  readonly line: number
  readonly top: number
}

/** `anchors` are in document order. Between two of them, positions are spread evenly. */
function interpolate(anchors: readonly Anchor[], at: number, from: keyof Anchor, to: keyof Anchor) {
  const next = anchors.find((anchor) => anchor[from] >= at) ?? anchors.at(-1)
  if (!next) return null
  const previous = anchors[anchors.indexOf(next) - 1]
  if (!previous || at >= next[from]) return next[to]
  const share = (at - previous[from]) / (next[from] - previous[from])
  return previous[to] + share * (next[to] - previous[to])
}

export const topOf = (anchors: readonly Anchor[], line: number): number =>
  interpolate(anchors, line, 'line', 'top') ?? 0

export const lineAt = (anchors: readonly Anchor[], top: number): number =>
  interpolate(anchors, top, 'top', 'line') ?? 1
