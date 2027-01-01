import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSettings } from '@/features/settings/model'
import { LiveImage, Nothing } from '@/features/viewer/view'
import type { DiagramKind } from '@co-write/shared'
import { DIAGRAM_NAMES, type Drawing } from '@/kit/diagrams'
import { useNear } from '@/kit/near'
import { themeOf } from '@/kit/themes'
import { diagramIntents } from './intent'
import { diagramKey, useDiagrams, type DiagramResult } from './model'

interface Shown {
  readonly result: DiagramResult | undefined
  /** The last one there was. */
  readonly drawing: Drawing | null
  /** What is wrong with the newest text that was drawn. */
  readonly error: string | null
}

/**
 * The diagram `source` describes, in the colors of the theme, once it is `wanted`. Until it is
 * drawn, what the calling view showed before stays.
 */
function useDiagram(kind: DiagramKind, source: string, wanted: boolean): Shown {
  const theme = useSettings((s) => themeOf(s.state.settings))
  const result = useDiagrams((s) => s.state.results.get(diagramKey(kind, source, theme.id)))
  const [before, setBefore] = useState<Shown>({ result: undefined, drawing: null, error: null })
  let shown = before
  if (result && result !== before.result) {
    shown =
      result.status === 'ready'
        ? { result, drawing: result.drawing, error: null }
        : { result, drawing: before.drawing, error: result.reason }
    setBefore(shown)
  }

  const asked = useRef<string | null>(null)
  useEffect(() => {
    // What is known is on screen already, so hold on to it before it is forgotten.
    const key = diagramKey(kind, source, theme.id)
    if (!wanted && !useDiagrams.getState().state.results.has(key)) return
    const typing = asked.current !== null && asked.current !== source
    asked.current = source
    return diagramIntents.request(kind, source, theme, typing)
  }, [kind, source, theme, wanted])
  return shown
}

/** A diagram in a document. A click shows it on top of `column`, where it can be zoomed. */
export function DiagramView({
  kind,
  source,
  column,
  line,
}: {
  kind: DiagramKind
  source: string
  column: Element | null
  line?: number
}) {
  const [place, near] = useNear<HTMLDivElement>()
  const { drawing, error } = useDiagram(kind, source, near)
  const [enlarged, setEnlarged] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const name = DIAGRAM_NAMES[kind]
  const close = () => {
    setEnlarged(false)
    button.current?.focus()
  }

  return (
    <div ref={place} data-line={line} className="my-4">
      {drawing && (
        <button
          ref={button}
          type="button"
          aria-label="Enlarge the diagram"
          className="block max-w-full cursor-zoom-in"
          onClick={() => setEnlarged(true)}
        >
          <img src={drawing.url} width={drawing.width} height={drawing.height} alt={name} />
        </button>
      )}
      {!drawing && !error && (
        <p className="flex h-24 items-center justify-center rounded-md bg-surface text-xs text-muted-foreground">
          Drawing…
        </p>
      )}
      {error && (
        <p role="status" className="rounded-md bg-surface px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      {enlarged &&
        drawing &&
        column &&
        createPortal(
          <div
            role="dialog"
            aria-label={name}
            className="absolute inset-0 z-10 flex flex-col bg-background"
            onKeyDown={(event) => event.key === 'Escape' && close()}
          >
            <LiveImage src={drawing.url} name={name} error={error} autoFocus />
            <button
              type="button"
              aria-label="Close"
              title="Close (Esc)"
              className="absolute top-2 right-2 rounded-sm bg-raised p-1 text-subtle-foreground hover:text-foreground"
              onClick={close}
            >
              <X className="size-4" />
            </button>
          </div>,
          column,
        )}
    </div>
  )
}

/** A diagram file on its own. */
export function OpenDiagram({ kind, source }: { kind: DiagramKind; source: string }) {
  const empty = source.trim() === ''
  const { drawing, error } = useDiagram(kind, source, !empty)
  if (empty) return <Nothing />
  if (!drawing && !error) return null
  return <LiveImage src={drawing?.url ?? null} name={DIAGRAM_NAMES[kind]} error={error} />
}
