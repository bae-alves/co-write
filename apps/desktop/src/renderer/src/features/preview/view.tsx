import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { ImageOff } from 'lucide-react'
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentProps,
  type MouseEvent,
} from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import { isReadOnly, useDocument } from '@/features/document/model'
import { editorIntents } from '@/features/editor/intent'
import { linkIntents } from '@/features/links/intent'
import { useSettings } from '@/features/settings/model'
import { remoteHost } from '@/kit/links'
import { lineAt, topOf, type Anchor } from '@/kit/scroll-map'
import { previewIntents } from './intent'
import { usePreview } from './model'

/** Links never navigate the app window; the ones that lead somewhere are followed. */
function followLink(event: MouseEvent) {
  const link = (event.target as HTMLElement).closest('a')
  if (!link) return
  event.preventDefault()
  void linkIntents.follow(link.getAttribute('href') ?? '')
}

/** Double-clicking a block goes to its Markdown. */
function goToSource(event: MouseEvent) {
  const clicked = event.target as HTMLElement
  const line = clicked.closest<HTMLElement>('[data-line]')?.dataset['line']
  if (line && !clicked.closest('a, input')) editorIntents.revealLine(Number(line))
}

/** Space left above a block that is scrolled to the top. */
const MARGIN_PX = 16

/** Where the page shows each line that starts a block, and the end of the last of `lines`. */
function anchorsOf(page: HTMLElement, lines: number): Anchor[] {
  const blocks = [...page.querySelectorAll<HTMLElement>('[data-line]')].map((block) => ({
    line: Number(block.dataset['line']),
    top: Math.max(0, block.offsetTop - MARGIN_PX),
  }))
  return [{ line: 1, top: 0 }, ...blocks, { line: lines + 1, top: page.scrollHeight }]
}

const lead = () => previewIntents.lead('preview')

/** The only inputs in the page are task boxes. The source decides what a click changes. */
function TaskBox(props: ComponentProps<'input'> & { 'data-task'?: string }) {
  const readOnly = useDocument((s) => isReadOnly(s.state))
  const toggle = () => previewIntents.toggleTask(Number(props['data-task']))
  return <input {...props} disabled={readOnly} onChange={toggle} />
}

/** Remote images only load if the user allows it; until then a card says what they are. */
function Picture({ src = '', alt, ...props }: ComponentProps<'img'> & { src?: string }) {
  const allowed = useSettings((s) => s.state.settings.remoteImages)
  const host = remoteHost(src)
  if (!host) return <img {...props} src={src} alt={alt} />
  if (allowed && /^https:/i.test(src)) {
    return <img {...props} src={src} alt={alt} referrerPolicy="no-referrer" />
  }
  const name = alt || new URL(src).pathname.split('/').at(-1) || host
  return (
    <span
      role="img"
      aria-label={`${name}, a remote image from ${host}`}
      title={
        allowed
          ? 'Only images with an https address can be loaded.'
          : 'Remote images are off. Turn them on in Settings.'
      }
      className="inline-flex max-w-full items-center gap-2 rounded-md bg-surface px-2 py-1 align-middle text-xs text-subtle-foreground"
    >
      <ImageOff className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{name}</span>
      <span className="truncate text-muted-foreground">{host}</span>
    </span>
  )
}

const toReact = { Fragment, jsx, jsxs, components: { img: Picture, input: TaskBox } }

/** The rendered column. The tree is already sanitized; it is turned into React elements, never into innerHTML. */
export function PreviewView() {
  const state = usePreview((s) => s.state)
  const scroller = useRef<HTMLDivElement>(null)

  const tree = state.tag === 'rendered' ? state.tree : null
  const content = useMemo(() => tree && toJsxRuntime(tree, toReact), [tree])

  const lines = tree?.position?.end.line ?? 1
  const { anchorLine, leader } =
    state.tag === 'rendered' ? state : { anchorLine: 1, leader: 'source' }
  const shown = useRef<{ content: typeof content; line: number } | null>(null)
  useLayoutEffect(() => {
    const page = scroller.current
    const { current } = shown
    shown.current = { content, line: anchorLine }
    if (!page) return
    if (current && current.content === content) {
      // The reader scrolled this page here, or it is here already.
      if (leader === 'preview' || current.line === anchorLine) return
    }
    page.scrollTop = topOf(anchorsOf(page, lines), anchorLine)
  }, [anchorLine, leader, content, lines])

  // At once, not in the next frame: the page may be rendered again before that.
  const report = () => {
    const page = scroller.current
    if (page) previewIntents.followPreview(lineAt(anchorsOf(page, lines), page.scrollTop))
  }

  const target = state.tag === 'rendered' ? state.target : null
  const reveal = useEffectEvent((id: string) => {
    scroller.current?.querySelector(`#${CSS.escape(id)}`)?.scrollIntoView()
    report()
  })
  useEffect(() => {
    if (target) reveal(target.id)
  }, [target])

  if (state.tag === 'empty') {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        Nothing to preview.
      </div>
    )
  }

  return (
    <div
      ref={scroller}
      className="relative min-h-0 flex-1 overflow-y-auto"
      onClick={followLink}
      onDoubleClick={goToSource}
      onScroll={report}
      onWheelCapture={lead}
      onPointerDownCapture={lead}
      onKeyDownCapture={lead}
      aria-label="Preview"
      role="document"
    >
      <article className="prose-wolfrose pb-[40vh]">{content}</article>
    </div>
  )
}
