import { toJsxRuntime } from 'hast-util-to-jsx-runtime'
import { useEffect, useMemo, useRef, type MouseEvent } from 'react'
import { Fragment, jsx, jsxs } from 'react/jsx-runtime'
import { editorIntents } from '@/features/editor/intent'
import { linkIntents } from '@/features/links/intent'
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
  if (line && !clicked.closest('a')) editorIntents.revealLine(Number(line))
}

/** The rendered column. The tree is already sanitized; it is turned into React elements, never into innerHTML. */
export function PreviewView() {
  const state = usePreview((s) => s.state)
  const scroller = useRef<HTMLDivElement>(null)

  const tree = state.tag === 'rendered' ? state.tree : null
  const content = useMemo(() => tree && toJsxRuntime(tree, { Fragment, jsx, jsxs }), [tree])

  const anchorLine = state.tag === 'rendered' ? state.anchorLine : 1
  useEffect(() => {
    const container = scroller.current
    if (!container) return
    if (anchorLine <= 1) {
      container.scrollTo({ top: 0 })
      return
    }
    const blocks = [...container.querySelectorAll<HTMLElement>('[data-line]')]
    const target = blocks.filter((el) => Number(el.dataset['line']) <= anchorLine).pop()
    if (target) container.scrollTo({ top: target.offsetTop - 16 })
  }, [anchorLine, content])

  const target = state.tag === 'rendered' ? state.target : null
  useEffect(() => {
    if (!target) return
    scroller.current?.querySelector(`#${CSS.escape(target.id)}`)?.scrollIntoView()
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
      aria-label="Preview"
      role="document"
    >
      <article className="prose-wolfrose">{content}</article>
    </div>
  )
}
