import { cn } from '@/lib/utils'
import { useExport } from './model'

/** In the status bar: an export under way, and what became of it. */
export function ExportNoticeView() {
  const state = useExport((s) => s.state)
  if (state.tag === 'idle') return null
  const failed = state.tag === 'told' && state.failed
  return (
    <span role={failed ? 'alert' : 'status'} className={cn('truncate', failed && 'text-warning')}>
      {state.tag === 'working' ? 'Exporting…' : state.notice}
    </span>
  )
}
