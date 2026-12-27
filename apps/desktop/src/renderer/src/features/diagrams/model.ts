import { createDfaModel } from '@/kit/dfa'
import type { DiagramKind } from '@co-write/shared'
import type { Drawing } from '@/kit/diagrams'

/** What became of a diagram. While it is being drawn there is no result. */
export type DiagramResult =
  | { readonly status: 'ready'; readonly drawing: Drawing }
  | { readonly status: 'failed'; readonly reason: string }

export interface Diagrams {
  readonly tag: 'ready'
  /** By `diagramKey`: the diagrams that are shown now or were a while ago. */
  readonly results: ReadonlyMap<string, DiagramResult>
}

export const diagramKey = (kind: DiagramKind, source: string): string => `${kind}\n${source}`

/** ready ⟲ */
export const useDiagrams = createDfaModel<Diagrams>(
  { tag: 'ready', results: new Map() },
  { ready: ['ready'] },
)
