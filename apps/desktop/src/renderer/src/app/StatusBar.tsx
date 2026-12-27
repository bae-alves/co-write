import { AssetNoticeView } from '@/features/assets/view'
import { DocumentStatusView, PeersView } from '@/features/document/view'
import { EditorStatusView } from '@/features/editor/view'
import { ExportNoticeView } from '@/features/export/view'
import { PdfStatusView } from '@/features/pdf/view'
import { ServerStatusView } from '@/features/server-status/view'
import { ZoomView } from '@/features/viewer/view'

export function StatusBar() {
  return (
    <footer className="flex h-6 shrink-0 items-center gap-3 bg-surface px-3 text-[11px] text-subtle-foreground">
      <DocumentStatusView />
      <AssetNoticeView />
      <ExportNoticeView />
      <div className="ml-auto flex items-center gap-3">
        <ZoomView />
        <PdfStatusView />
        <EditorStatusView />
        <PeersView />
        <ServerStatusView />
      </div>
    </footer>
  )
}
