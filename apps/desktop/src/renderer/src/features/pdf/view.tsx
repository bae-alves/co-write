import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { fileName } from '@/kit/links'
import { useNear } from '@/kit/near'
import { pdfIntents } from './intent'
import { usePdf } from './model'

/** Kept free on both sides of the pages. */
const MARGIN_PX = 12

function zoomByKey(event: KeyboardEvent) {
  if (event.ctrlKey || event.altKey || event.metaKey) return
  if (event.key === '+' || event.key === '=') pdfIntents.zoomIn()
  if (event.key === '-') pdfIntents.zoomOut()
  if (event.key === '0') pdfIntents.fit()
}

/** One page, which only has a drawing while it is near the screen. */
function Page({
  number,
  width,
  ...first
}: {
  number: number
  width: number
  ratio: number
  version: number
}) {
  const { version } = first
  const [place, near] = useNear<HTMLDivElement>(true)
  const [own, setOwn] = useState<{ version: number; ratio: number | null } | null>(null)

  useEffect(() => {
    const box = place.current
    if (!near || !box || width <= 0) return
    const abort = new AbortController()
    pdfIntents.draw(number, width, abort.signal).then(
      (drawing) => {
        if (!drawing || abort.signal.aborted) return
        // The old drawing stays, stretched, until there is a new one.
        drawing.canvas.className = 'size-full'
        box.replaceChildren(drawing.canvas)
        setOwn({ version, ratio: drawing.ratio })
      },
      () => {
        if (abort.signal.aborted) return
        box.replaceChildren()
        setOwn({ version, ratio: null })
      },
    )
    return () => abort.abort()
  }, [place, near, number, width, version])

  useEffect(() => {
    const box = place.current
    if (!near) box?.replaceChildren()
  }, [place, near])

  const broken = own !== null && own.version === version && own.ratio === null
  return (
    <div
      role="img"
      aria-label={`Page ${number}`}
      className="relative mx-auto mb-3 bg-white shadow-md"
      style={{ width, height: width * (own?.ratio ?? first.ratio) }}
    >
      <div ref={place} className="size-full" />
      {broken && (
        <p className="absolute inset-x-0 top-1/3 text-center text-sm text-black/60">
          This page can’t be shown.
        </p>
      )}
    </div>
  )
}

/** A PDF file on its own: scroll, and zoom with Ctrl+wheel, `+`, `-` and `0`. */
export function OpenPdf({ path }: { path: string }) {
  const state = usePdf((s) => s.state)
  const box = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  const width = state.tag === 'open' && state.path === path ? Math.max(0, room) * state.zoom : 0

  useEffect(() => pdfIntents.open(path), [path])

  useEffect(() => {
    const page = box.current
    if (!page) return
    page.focus()
    const measure = () => setRoom(page.clientWidth - 2 * MARGIN_PX)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(page)
    // By hand, because React's wheel listeners can't keep the box from scrolling.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      pdfIntents.zoomBy(event.deltaY)
    }
    page.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      observer.disconnect()
      page.removeEventListener('wheel', onWheel)
    }
  }, [])

  const zoom = state.tag === 'open' ? state.zoom : 1
  const before = useRef({ width: 0, zoom })
  useLayoutEffect(() => {
    const page = box.current
    const old = before.current
    if (!page || width === 0) return
    before.current = { width, zoom }
    if (old.width === 0 || old.width === width) return
    const grown = width / old.width
    // Zooming keeps the middle in its place; a column of another width what is at the top.
    const zoomed = zoom !== old.zoom
    const [x, y] = zoomed ? [page.clientWidth / 2, page.clientHeight / 2] : [0, 0]
    page.scrollLeft = (page.scrollLeft + x) * grown - x
    page.scrollTop = (page.scrollTop + y) * grown - y
  }, [width, zoom])

  const returned = useRef<string | null>(null)
  const top = state.tag === 'open' ? state.top : 0
  useLayoutEffect(() => {
    if (!box.current || width === 0 || returned.current === path) return
    returned.current = path
    box.current.scrollTop = top * width
  }, [path, top, width])

  return (
    <div
      ref={box}
      role="region"
      aria-label="PDF"
      tabIndex={0}
      className="min-h-0 flex-1 overflow-auto p-3 outline-none [scrollbar-gutter:stable]"
      onKeyDown={zoomByKey}
      onScroll={(event) => width > 0 && pdfIntents.scrolled(event.currentTarget.scrollTop / width)}
    >
      {state.tag === 'loading' && (
        <p role="status" className="text-sm text-muted-foreground">
          Opening {fileName(state.path)}…
        </p>
      )}
      {state.tag === 'failed' && (
        <p role="alert" className="text-sm text-destructive">
          {fileName(state.path)} can’t be shown: {state.reason}
        </p>
      )}
      {state.tag === 'open' &&
        Array.from({ length: state.pages }, (_, i) => (
          <Page key={i} number={i + 1} width={width} ratio={state.ratio} version={state.version} />
        ))}
    </div>
  )
}

/** The size and the zoom in the status bar. A click fits the pages to the column again. */
export function PdfStatusView() {
  const state = usePdf((s) => s.state)
  if (state.tag !== 'open') return null
  return (
    <>
      <span>
        {state.pages.toLocaleString('en')} {state.pages === 1 ? 'page' : 'pages'}
      </span>
      <button
        type="button"
        aria-label="Zoom"
        title="Click to fit the width."
        className="rounded-sm px-1 hover:bg-raised focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={pdfIntents.fit}
      >
        {Math.round(state.zoom * 100)}%
      </button>
    </>
  )
}
