export type DiagramKind = 'mermaid' | 'plantuml'

/** A diagram as an image. */
export interface Drawing {
  readonly url: string
  readonly width: number
  readonly height: number
}
