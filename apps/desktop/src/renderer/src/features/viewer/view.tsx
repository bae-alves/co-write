import {
  useEffect,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { flushSync } from 'react-dom'
import { shiftToKeep } from '@/kit/zoom'
import { viewerIntents } from './intent'
import { scaleOf, useViewer } from './model'

/** Kept free around the image. */
const MARGIN_PX = 24

const KEYS: Readonly<Record<string, () => void>> = {
  '+': viewerIntents.zoomIn,
  '=': viewerIntents.zoomIn,
  '-': viewerIntents.zoomOut,
  '0': viewerIntents.fit,
  '1': viewerIntents.actualSize,
}

function zoomByKey(event: KeyboardEvent) {
  if (event.ctrlKey || event.altKey || event.metaKey) return
  KEYS[event.key]?.()
}

/** Dragging scrolls the box, as if the image were pushed around on a table. */
function usePan() {
  const last = useRef<{ x: number; y: number } | null>(null)
  const stop = () => (last.current = null)
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      last.current = { x: event.clientX, y: event.clientY }
    },
    onPointerMove({ currentTarget: box, clientX: x, clientY: y }: PointerEvent<HTMLElement>) {
      if (!last.current) return
      box.scrollLeft += last.current.x - x
      box.scrollTop += last.current.y - y
      last.current = { x, y }
    },
    onPointerUp: stop,
    onPointerCancel: stop,
  }
}

/** One image to look at closely: zoom with Ctrl+wheel, `+`, `-`, `0` and `1`, drag to pan. */
export function ImageViewer({
  src,
  name,
  autoFocus = false,
  onError,
}: {
  src: string
  name: string
  autoFocus?: boolean
  onError?: () => void
}) {
  const state = useViewer((s) => s.state)
  const scale = scaleOf(state)
  const box = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLImageElement>(null)
  const pan = usePan()

  useEffect(() => {
    const page = box.current
    if (!page) return
    const close = viewerIntents.open()
    const measure = () =>
      viewerIntents.measured({
        // Not the inside: scrollbars that come and go would change the scale they depend on.
        box: {
          width: page.offsetWidth - 2 * MARGIN_PX,
          height: page.offsetHeight - 2 * MARGIN_PX,
        },
      })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(page)
    return () => {
      observer.disconnect()
      close()
    }
  }, [])

  useEffect(() => {
    if (autoFocus) box.current?.focus()
  }, [autoFocus])

  /** What zooming keeps in place: the point under the pointer, or else the middle of the box. */
  const pointer = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    const page = box.current
    if (!page) return
    // By hand, because React's wheel listeners can't keep the box from scrolling.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      pointer.current = { x: event.clientX, y: event.clientY }
      // Drawn before the pointer is forgotten again.
      flushSync(() => viewerIntents.zoomBy(event.deltaY))
      pointer.current = null
    }
    page.addEventListener('wheel', onWheel, { passive: false })
    return () => page.removeEventListener('wheel', onWheel)
  }, [])

  const before = useRef<DOMRect | null>(null)
  const remember = () => (before.current = picture.current?.getBoundingClientRect() ?? null)
  useLayoutEffect(() => {
    const page = box.current
    const after = picture.current?.getBoundingClientRect()
    if (page && after && before.current) {
      const { left, top, width, height } = page.getBoundingClientRect()
      const { x, y } = pointer.current ?? { x: left + width / 2, y: top + height / 2 }
      const [was, is] = [before.current, after]
      page.scrollLeft += shiftToKeep(
        x,
        { start: was.left, length: was.width },
        { start: is.left, length: is.width },
      )
      page.scrollTop += shiftToKeep(
        y,
        { start: was.top, length: was.height },
        { start: is.top, length: is.height },
      )
    }
    remember()
  }, [scale])

  const image = state.tag === 'open' ? state.image : null
  const style: CSSProperties =
    image && scale !== null
      ? {
          width: image.width * scale,
          height: image.height * scale,
          ...(scale > 4 && { imageRendering: 'pixelated' }),
        }
      : { visibility: 'hidden' }

  return (
    <div
      ref={box}
      role="region"
      aria-label="Image"
      tabIndex={0}
      className="flex min-h-0 flex-1 cursor-grab overflow-auto outline-none select-none active:cursor-grabbing"
      onKeyDown={zoomByKey}
      onScroll={remember}
      {...pan}
    >
      {/* `m-auto` centres it, and unlike centring by the box leaves every edge reachable. */}
      <div className="m-auto" style={{ padding: MARGIN_PX }}>
        <img
          ref={picture}
          src={src}
          alt={name}
          draggable={false}
          style={style}
          className="checkerboard max-w-none"
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
            viewerIntents.measured({
              image: { width: Math.max(1, naturalWidth), height: Math.max(1, naturalHeight) },
            })
          }
          onError={onError}
        />
      </div>
    </div>
  )
}

export const Nothing = () => (
  <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
    Nothing to preview.
  </div>
)

/** An image that is drawn from text being edited, and below it what is wrong with the text. */
export function LiveImage({
  src,
  error,
  ...image
}: {
  /** Null if there never was a right one. */
  src: string | null
  name: string
  error: string | null
  autoFocus?: boolean
}) {
  return (
    <>
      {src ? <ImageViewer src={src} {...image} /> : <Nothing />}
      {error && (
        <p role="status" className="bg-surface px-3 py-1.5 text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  )
}

/** The zoom in the status bar. A click switches between fitting and the actual size. */
export function ZoomView() {
  const state = useViewer((s) => s.state)
  const scale = scaleOf(state)
  if (state.tag === 'closed' || scale === null) return null
  return (
    <button
      type="button"
      aria-label="Zoom"
      title={state.zoom === 'fit' ? 'Fits the window. Click for 100%.' : 'Click to fit the window.'}
      className="rounded-sm px-1 hover:bg-raised focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      onClick={viewerIntents.toggleFit}
    >
      {Math.round(scale * 100)}%
    </button>
  )
}
