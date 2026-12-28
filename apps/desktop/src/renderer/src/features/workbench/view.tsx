import { columnsOf, commandById } from '@co-write/shared'
import { Files, ListTree, Search } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import {
  Group,
  Panel,
  Separator,
  useGroupRef,
  type Layout,
  type LayoutChangedMeta,
  type PanelProps,
} from 'react-resizable-panels'
import { kindOf, useDocument, type DocumentState } from '@/features/document/model'
import { useProject, type Project } from '@/features/project/model'
import { IconButton } from '@/components/ui/section'
import { cn } from '@/lib/utils'
import { lockOf, shownColumns, workbenchIntents } from './intent'
import { useWorkbench, type Column, type Columns, type SidebarView } from './model'

const COLUMNS: readonly { column: Column; label: string }[] = [
  { column: 'files', label: 'Files' },
  { column: 'source', label: 'Source' },
  { column: 'preview', label: 'Preview' },
]

/** A window split in three; the column the button controls is filled while it is visible. */
function ColumnIcon({ column, visible }: { column: Column; visible: boolean }) {
  const x = column === 'files' ? 2.5 : column === 'source' ? 6.5 : 11
  const width = column === 'files' ? 4 : 4.5
  return (
    <svg viewBox="0 0 18 14" className="h-3.5 w-[18px]" aria-hidden>
      <rect x="1" y="1" width="16" height="12" rx="2" fill="none" stroke="currentColor" />
      <path d="M6.5 1v12M11 1v12" stroke="currentColor" strokeOpacity="0.45" />
      {visible && <rect x={x} y="2.5" width={width} height="9" rx="0.5" fill="currentColor" />}
    </svg>
  )
}

/** What the open file has something to show in. */
const useOpenColumns = () => useDocument((s) => columnsOf(kindOf(s.state)))

/** The columns that are on screen; null while the layout is being loaded. */
export function useShownColumns(): Columns | null {
  const wanted = useWorkbench((s) => (s.state.tag === 'ready' ? s.state.columns : null))
  const has = useOpenColumns()
  return useMemo(() => wanted && shownColumns(wanted, has), [wanted, has])
}

const LOCKS: Readonly<Record<NonNullable<ReturnType<typeof lockOf>>, string>> = {
  missing: 'this kind of file has none',
  only: 'this kind of file has nothing else to show',
  last: 'show Source or Preview to hide this',
}

/** VS Code–style layout toggles for the top-left of the toolbar. */
export function ColumnToggles() {
  const state = useWorkbench((s) => s.state)
  const has = useOpenColumns()
  const shown = useShownColumns()
  if (state.tag !== 'ready' || !shown) return null
  return (
    <div className="flex items-center gap-0.5" role="toolbar" aria-label="Columns">
      {COLUMNS.map(({ column, label }) => {
        const shortcut = commandById(`toggle-${column}`).accelerator
        const visible = shown[column]
        const lock = lockOf(state.columns, has, column)
        return (
          <button
            key={column}
            type="button"
            aria-pressed={visible}
            aria-disabled={lock !== null}
            aria-label={`Toggle ${label}`}
            title={lock ? `${label} (${LOCKS[lock]})` : `Toggle ${label} (${shortcut})`}
            onClick={() => workbenchIntents.toggle(column)}
            className={cn(
              'grid size-7 place-items-center rounded-md transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              visible ? 'text-primary' : 'text-muted-foreground hover:text-subtle-foreground',
              lock && 'cursor-default hover:bg-transparent',
            )}
          >
            <ColumnIcon column={column} visible={visible} />
          </button>
        )
      })}
    </div>
  )
}

const SIDEBAR = [
  { view: 'files', label: 'Files', Icon: Files },
  { view: 'search', label: 'Search', Icon: Search },
  { view: 'outline', label: 'Outline', Icon: ListTree },
] as const

/** The files column. The views that don't show stay as they are, hidden, as columns do. */
export function Sidebar(views: Record<SidebarView, ReactNode>) {
  const shown = useWorkbench((s) => (s.state.tag === 'ready' ? s.state.sidebar : 'files'))
  return (
    <>
      <div
        role="toolbar"
        aria-label="Sidebar"
        className="flex shrink-0 items-center gap-0.5 px-1.5 pt-1"
      >
        {SIDEBAR.map(({ view, label, Icon }) => (
          <IconButton
            key={view}
            label={label}
            aria-pressed={view === shown}
            className={cn(view === shown && 'bg-raised text-primary')}
            onClick={() => workbenchIntents.showSidebar(view)}
          >
            <Icon />
          </IconButton>
        ))}
      </div>
      {SIDEBAR.map(({ view }) => (
        <div key={view} hidden={view !== shown} className="flex min-h-0 flex-1 flex-col">
          {views[view]}
        </div>
      ))}
    </>
  )
}

const SIZES: Record<Column, Pick<PanelProps, 'minSize' | 'maxSize' | 'groupResizeBehavior'>> = {
  // The file list keeps its width when the window resizes; the other two share the rest.
  files: { minSize: '160px', maxSize: '40%', groupResizeBehavior: 'preserve-pixel-size' },
  source: { minSize: '240px' },
  preview: { minSize: '240px' },
}

const FILES_WIDTH_PX = 240

/**
 * One column. Hidden columns are collapsed to zero width rather than unmounted, so the editor
 * keeps its cursor and scroll position while hidden.
 */
function ColumnPanel({
  column,
  visible,
  children,
}: {
  column: Column
  visible: boolean
  children: ReactNode
}) {
  return (
    <Panel
      id={column}
      collapsible
      collapsedSize={0}
      {...SIZES[column]}
      className={cn(
        'flex min-w-0 flex-col overflow-hidden',
        column === 'files' ? 'bg-surface' : 'bg-background',
      )}
      aria-hidden={!visible}
      inert={!visible}
    >
      {children}
    </Panel>
  )
}

function ResizeHandle({ shown }: { shown: boolean }) {
  return (
    <Separator
      disabled={!shown}
      className={cn(
        'relative w-px bg-separator transition-colors outline-none after:absolute after:inset-y-0 after:-left-1 after:w-2 data-[separator=active]:bg-primary data-[separator=hover]:bg-primary/60',
        !shown && 'hidden',
      )}
    />
  )
}

/** The file list keeps its width in pixels; the documents have the rest. */
function outerLayout(columns: Columns, groupWidth: number, filesPx: number): Layout {
  const files = columns.files ? Math.min(40, (filesPx / Math.max(groupWidth, 1)) * 100) : 0
  return { files, documents: 100 - files }
}

/** Source and preview share their space in the ratio the user last dragged them to. */
function innerLayout({ source, preview }: Columns, sourceShare: number): Layout {
  const share = source && preview ? sourceShare * 100 : 100
  return { source: source ? share : 0, preview: preview ? (source ? 100 - share : 100) : 0 }
}

/**
 * The window below the toolbar, laid out VS Code style: the files, and next to them the open
 * documents, with their tabs above the source and the preview.
 */
export function Workbench(props: Record<Column | 'tabs', ReactNode>) {
  const columns = useShownColumns()
  const outer = useGroupRef()
  const inner = useGroupRef()
  const element = useRef<HTMLDivElement>(null)
  const filesPx = useRef(FILES_WIDTH_PX)
  const sourceShare = useRef(0.5)

  useEffect(() => {
    workbenchIntents.load()
  }, [])

  useLayoutEffect(() => {
    if (!columns || !element.current) return
    outer.current?.setLayout(outerLayout(columns, element.current.offsetWidth, filesPx.current))
    inner.current?.setLayout(innerLayout(columns, sourceShare.current))
  }, [columns, outer, inner])

  if (!columns) return null

  /** Both remember what the user dragged to, and hide a column dragged shut. */
  const onOuterChanged = (layout: Layout, meta: LayoutChangedMeta) => {
    if (!meta.isUserInteraction || !element.current) return
    const files = layout['files'] ?? 0
    if (files > 0) filesPx.current = (files / 100) * element.current.offsetWidth
    workbenchIntents.setVisible('files', files > 0)
  }
  const onInnerChanged = (layout: Layout, meta: LayoutChangedMeta) => {
    if (!meta.isUserInteraction) return
    const [source = 0, preview = 0] = [layout['source'], layout['preview']]
    if (source > 0 && preview > 0) sourceShare.current = source / (source + preview)
    workbenchIntents.setVisible('source', source > 0)
    workbenchIntents.setVisible('preview', preview > 0)
  }

  return (
    <Group
      orientation="horizontal"
      className="min-h-0 flex-1"
      groupRef={outer}
      elementRef={element}
      defaultLayout={outerLayout(columns, window.innerWidth, FILES_WIDTH_PX)}
      onLayoutChanged={onOuterChanged}
    >
      <ColumnPanel column="files" visible={columns.files}>
        {props.files}
      </ColumnPanel>
      <ResizeHandle shown={columns.files} />
      <Panel id="documents" minSize="240px" className="flex min-w-0 flex-col overflow-hidden">
        {props.tabs}
        <Group
          orientation="horizontal"
          className="min-h-0 flex-1"
          groupRef={inner}
          defaultLayout={innerLayout(columns, 0.5)}
          onLayoutChanged={onInnerChanged}
        >
          <ColumnPanel column="source" visible={columns.source}>
            {props.source}
          </ColumnPanel>
          <ResizeHandle shown={columns.source && columns.preview} />
          <ColumnPanel column="preview" visible={columns.preview}>
            {props.preview}
          </ColumnPanel>
        </Group>
      </Panel>
    </Group>
  )
}

/** `● notes.md — folder — co-write`; the dot marks unsaved changes. */
export function windowTitle(document: DocumentState, project: Project): string {
  const folder = project.tag === 'open' ? project.name : null
  if (document.tag === 'empty') return [folder, 'co-write'].filter(Boolean).join(' — ')
  const dirty = document.tag === 'local' && document.dirty
  const place = document.ref.kind === 'remote' ? 'Shared' : folder
  return [`${dirty ? '● ' : ''}${document.title}`, place, 'co-write'].filter(Boolean).join(' — ')
}

/** The native window follows the page's title. React hoists it into the document head. */
export function WindowTitle() {
  const document = useDocument((s) => s.state)
  const project = useProject((s) => s.state)
  return <title>{windowTitle(document, project)}</title>
}
