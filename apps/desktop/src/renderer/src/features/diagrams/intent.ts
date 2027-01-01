import type { DiagramKind } from '@co-write/shared'
import type { Drawing } from '@/kit/diagrams'
import { message } from '@/kit/errors'
import { schedule, type Schedule } from '@/kit/schedule'
import type { Theme } from '@/kit/themes'
import { diagramKey, useDiagrams, type DiagramResult } from './model'
import { diagramRepository, type DiagramRepository } from './repository'

export interface DiagramDeps {
  readonly model: typeof useDiagrams
  readonly repository: DiagramRepository
  /** How many results nobody shows are kept, in case they come back. */
  readonly idleResults: number
  readonly schedule: Schedule
}

interface Job {
  readonly kind: DiagramKind
  readonly source: string
  readonly theme: Theme
  /** How many diagrams had been drawn when this one was asked for. */
  readonly turn: number
}

/** A drawing for something else than the page. */
interface Order {
  readonly kind: DiagramKind
  readonly source: string
  /** Null for paper. */
  readonly theme: Theme | null
  readonly done: (drawing: Drawing | null) => void
}

const TYPING_PAUSE_MS = 250

const drawingOf = (result: DiagramResult): Drawing | null =>
  result.status === 'ready' ? result.drawing : null

/** Diagrams drawn when a view shows them: one at a time, because drawing one blocks the page. */
export function createDiagramIntents({ model, repository, idleResults, schedule }: DiagramDeps) {
  /** By key, how many views show the diagram. */
  const views = new Map<string, number>()
  /** Results without views, the one idle longest first. */
  const idle = new Set<string>()
  const queue = new Map<string, Job>()
  /** Drawn when the queue is empty. */
  const orders: Order[] = []
  let drawing: string | null = null
  let running = false
  let turn = 0

  const results = () => model.getState().state.results
  const publish = (change: (results: Map<string, DiagramResult>) => void) => {
    const next = new Map(results())
    change(next)
    model.getState().go({ tag: 'ready', results: next })
  }

  const trim = () => {
    const surplus = [...idle].slice(0, Math.max(0, idle.size - idleResults))
    if (surplus.length === 0) return
    surplus.forEach((key) => idle.delete(key))
    publish((next) => surplus.forEach((key) => next.delete(key)))
  }

  /** What was asked for last is what the reader looks at. Of what came together, the first. */
  const takeNext = (): [string, Job] | undefined => {
    const [next] = [...queue].sort(([, a], [, b]) => b.turn - a.turn)
    if (next) queue.delete(next[0])
    return next
  }

  const render = (kind: DiagramKind, source: string, theme: Theme | null) =>
    repository.render(kind, source, theme).then(
      (drawing): DiagramResult => ({ status: 'ready', drawing }),
      (error: unknown): DiagramResult => ({ status: 'failed', reason: message(error) }),
    )

  const drawNext = async () => {
    const next = takeNext()
    if (!next) {
      const order = orders.shift()
      if (order) order.done(drawingOf(await render(order.kind, order.source, order.theme)))
      else running = false
      if (order) schedule(drawNext, 0)
      return
    }
    const [key, { kind, source, theme }] = next
    drawing = key
    turn++
    const result = await render(kind, source, theme)
    drawing = null
    publish((next) => next.set(key, result))
    if (!views.has(key)) idle.add(key)
    trim()
    schedule(drawNext, 0)
  }

  const run = () => {
    if (running) return
    running = true
    schedule(drawNext, 0)
  }

  const enqueue = (key: string, job: Omit<Job, 'turn'>) => {
    if (key === drawing || results().has(key)) return
    queue.set(key, { ...job, turn })
    run()
  }

  return {
    /**
     * Draws a diagram for an export, once the page has what it waits for: the engines draw one at a
     * time, in the colors they were told last. For paper without a theme. Null if it can't be drawn.
     */
    async draw(kind: DiagramKind, source: string, theme: Theme | null): Promise<Drawing | null> {
      const known = theme ? results().get(diagramKey(kind, source, theme.id)) : undefined
      if (known) return drawingOf(known)
      return new Promise((done) => {
        orders.push({ kind, source, theme, done })
        run()
      })
    },

    /**
     * A view shows this diagram; while its author is `typing`, only once they pause. Returns the
     * function to call when the view no longer does.
     */
    request(kind: DiagramKind, source: string, theme: Theme, typing: boolean): () => void {
      const key = diagramKey(kind, source, theme.id)
      views.set(key, (views.get(key) ?? 0) + 1)
      idle.delete(key)
      const ask = () => enqueue(key, { kind, source, theme })
      const cancel = typing ? schedule(ask, TYPING_PAUSE_MS) : ask()
      let released = false
      return () => {
        if (released) return
        released = true
        cancel?.()
        const left = views.get(key)! - 1
        if (left > 0) return void views.set(key, left)
        views.delete(key)
        queue.delete(key)
        if (!results().has(key)) return
        idle.add(key)
        trim()
      }
    },
  }
}

export const diagramIntents = createDiagramIntents({
  model: useDiagrams,
  repository: diagramRepository,
  idleResults: 200,
  schedule,
})
