import { fileKind, isImage, type DiagramKind } from '@co-write/shared'
import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
  type ComponentProps,
  type MouseEvent,
} from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import { AssetImage, ImageCard, OpenImage } from '@/features/assets/view'
import { DiagramView, OpenDiagram } from '@/features/diagrams/view'
import { isReadOnly, localPath, useDocument } from '@/features/document/model'
import { editorIntents } from '@/features/editor/intent'
import { linkIntents } from '@/features/links/intent'
import { OpenPdf } from '@/features/pdf/view'
import { useSettings } from '@/features/settings/model'
import { remoteHost, resolveLink } from '@/kit/links'
import { lineAt, topOf, type Anchor } from '@/kit/scroll-map'
import { LiveImage, Nothing } from '@/features/viewer/view'
import { previewIntents } from './intent'
import { usePreview } from './model'

/**
 * Links never navigate the app window; the ones that lead somewhere are followed. An image that
 * isn't part of a link leads to its own file.
 */
function followLink(event: MouseEvent) {
  const clicked = event.target as HTMLElement
  const link = clicked.closest('a')
  if (link) event.preventDefault()
  const href =
    link?.getAttribute('href') ?? clicked.closest<HTMLElement>('[data-href]')?.dataset['href']
  if (href) void linkIntents.follow(href)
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

/** An image from the web, which only loads if the user allows it. */
function RemoteImage({ src, host, alt, title }: ImageProps & { host: string }) {
  const allowed = useSettings((s) => s.state.settings.remoteImages)
  if (allowed && /^https:/i.test(src)) {
    return <img src={src} alt={alt} title={title} referrerPolicy="no-referrer" />
  }
  const name = alt || new URL(src).pathname.split('/').at(-1) || host
  return (
    <ImageCard
      name={name}
      detail={host}
      label={`${name}, a remote image from ${host}`}
      reason={
        allowed
          ? 'Only images with an https address can be loaded.'
          : 'Remote images are off. Turn them on in Settings.'
      }
    />
  )
}

interface ImageProps {
  readonly src: string
  readonly alt?: string
  readonly title?: string
}

/** An ```svg block. While it is being written there may be nothing to show. */
function InlineSvg({ src, alt = '' }: ImageProps) {
  const [broken, setBroken] = useState('')
  if (broken === src) return <ImageCard name={alt} reason="This SVG has an error." />
  return <img src={src} alt={alt} onError={() => setBroken(src)} />
}

/** Images come from the web or from the document's folder; a card says why one is missing. */
function Picture({ src = '', alt = '', title }: Partial<ImageProps>) {
  const from = useDocument((s) => localPath(s.state))
  if (src.startsWith('data:')) return <InlineSvg src={src} alt={alt} />
  const host = remoteHost(src)
  if (host) return <RemoteImage src={src} host={host} alt={alt} title={title} />
  const target = from === null ? null : resolveLink(src, from)
  if (target?.kind === 'file' && isImage(fileKind(target.path))) {
    return (
      <span data-href={src} className="cursor-zoom-in">
        <AssetImage path={target.path} alt={alt} title={title} />
      </span>
    )
  }
  return (
    <ImageCard
      name={alt || src}
      reason={
        from === null
          ? "Images in shared documents aren't stored on the server yet."
          : 'Not an image in this folder.'
      }
    />
  )
}

/** The preview column, for what covers the page. */
const Column = createContext<Element | null>(null)

/** A `<cw-diagram>`, which `rehypeDiagrams` makes of code blocks. */
function Diagram({
  'data-line': line,
  ...diagram
}: {
  kind: DiagramKind
  source: string
  'data-line'?: number
}) {
  return <DiagramView {...diagram} line={line} column={use(Column)} />
}

const components = { img: Picture, input: TaskBox, 'cw-diagram': Diagram }
const toReact = { Fragment, jsx, jsxs, components }

const Viewed = ({ path }: { path: string }) =>
  fileKind(path) === 'pdf' ? <OpenPdf path={path} /> : <OpenImage path={path} />

/** The rendered column. The tree is already sanitized; it is turned into React elements, never into innerHTML. */
export function PreviewView() {
  const state = usePreview((s) => s.state)
  const session = useDocument((s) => ('session' in s.state ? s.state.session : null))
  const [column, setColumn] = useState<HTMLElement | null>(null)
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
  const reveal = useEffectEvent((place: NonNullable<typeof target>) => {
    const page = scroller.current
    if (!page) return
    if ('line' in place) page.scrollTop = topOf(anchorsOf(page, lines), place.line)
    else page.querySelector(`#${CSS.escape(place.id)}`)?.scrollIntoView()
    report()
  })
  useEffect(() => {
    if (target) reveal(target)
  }, [target])

  if (state.tag === 'empty') return <Nothing />

  if (state.tag !== 'rendered') {
    return (
      <div className="flex min-h-0 flex-1 flex-col" aria-label="Preview" role="document">
        {state.tag === 'viewed' && <Viewed key={state.path} path={state.path} />}
        {state.tag === 'diagram' && (
          <OpenDiagram key={session} kind={state.kind} source={state.source} />
        )}
        {state.tag === 'drawing' && (
          <LiveImage key={session} src={state.url} name="The open SVG file" error={state.error} />
        )}
      </div>
    )
  }

  return (
    <div ref={setColumn} className="relative flex min-h-0 flex-1 flex-col">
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
        <Column value={column}>
          {/* Diagrams remember what they showed last, which means nothing in another document. */}
          <article key={session} className="prose-wolfrose pb-[40vh]">
            {content}
          </article>
        </Column>
      </div>
    </div>
  )
}
