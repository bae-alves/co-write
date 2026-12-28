import { useEffect, useMemo, useRef } from 'react'
import { ListRow, SectionHeader } from '@/components/ui/section'
import { documentIntents } from '@/features/document/intent'
import { useEditor } from '@/features/editor/model'
import { usePreview } from '@/features/preview/model'
import { headingsIn } from '@/kit/markdown'

/** The headings of the open document, with the one that the cursor is under. */
export function OutlineView() {
  const tree = usePreview((s) => (s.state.tag === 'rendered' ? s.state.tree : null))
  const line = useEditor((s) => (s.state.tag === 'attached' ? s.state.line : 0))
  const headings = useMemo(() => (tree ? headingsIn(tree) : []), [tree])
  const current = headings.findLastIndex((heading) => heading.line <= line)
  const top = Math.min(...headings.map(({ level }) => level))
  const row = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    row.current?.scrollIntoView({ block: 'nearest' })
  }, [current])

  return (
    <section aria-label="Outline" className="flex min-h-0 flex-1 flex-col">
      <SectionHeader title="Outline" />
      {headings.length === 0 && (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {tree ? 'No headings yet.' : 'Open a Markdown document to see its headings.'}
        </p>
      )}
      <nav aria-label="Headings" className="min-h-0 flex-1 overflow-y-auto pb-2">
        {headings.map((heading, index) => (
          <ListRow
            key={heading.id}
            ref={index === current ? row : undefined}
            active={index === current}
            depth={heading.level - top}
            title={heading.text}
            onClick={() => documentIntents.goTo({ line: heading.line })}
          >
            <span className="truncate">{heading.text || '(empty)'}</span>
          </ListRow>
        ))}
      </nav>
    </section>
  )
}
