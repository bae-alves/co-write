import { columnsOf, type ContentColumns } from '@co-write/shared'
import { kindOf, useDocument } from '@/features/document/model'
import {
  DEFAULT_COLUMNS,
  useWorkbench,
  type Column,
  type Columns,
  type DialogKind,
  type SidebarView,
  type Workbench,
} from './model'
import { workbenchRepository, type WorkbenchRepository } from './repository'

/** Source or preview must stay visible: a window with only a file list has nothing to show. */
export function canHide(columns: Columns, column: Column): boolean {
  if (column === 'files') return true
  return column === 'source' ? columns.preview : columns.source
}

/**
 * The columns that show: those the user wants, if the open file has something for them. All that it
 * has if that leaves none.
 */
export function shownColumns(wanted: Columns, has: ContentColumns): Columns {
  const source = wanted.source && has.source
  const preview = wanted.preview && has.preview
  return { files: wanted.files, ...(source || preview ? { source, preview } : has) }
}

/** Why a column can't be toggled: the open file has nothing for it, or for no other, or no other shows. */
export function lockOf(
  wanted: Columns,
  has: ContentColumns,
  column: Column,
): 'missing' | 'only' | 'last' | null {
  if (column === 'files') return null
  if (!has[column]) return 'missing'
  if (!has[column === 'source' ? 'preview' : 'source']) return 'only'
  const shown = shownColumns(wanted, has)
  return shown[column] && !canHide(shown, column) ? 'last' : null
}

const sane = (columns: Columns): Columns =>
  columns.source || columns.preview ? columns : { ...columns, source: true }

export interface WorkbenchDeps {
  readonly model: typeof useWorkbench
  readonly repository: WorkbenchRepository
  /** What the open file has something to show in. */
  readonly openColumns: () => ContentColumns
}

export function createWorkbenchIntents({ model, repository, openColumns }: WorkbenchDeps) {
  /** The layout to restore next time: excludes changes made with `remember: false`. */
  let remembered = DEFAULT_COLUMNS
  const ready = (): Extract<Workbench, { tag: 'ready' }> => {
    const state = model.getState().state
    if (state.tag === 'ready') return state
    const next = {
      tag: 'ready' as const,
      columns: sane({ ...DEFAULT_COLUMNS, ...repository.loadColumns() }),
      sidebar: 'files' as const,
      dialog: null,
    }
    model.getState().go(next)
    remembered = next.columns
    return next
  }

  return {
    /** Restores the column layout the user left last time. */
    load(): void {
      ready()
    },

    /** Whether the column is on screen. */
    shows: (column: Column): boolean => shownColumns(ready().columns, openColumns())[column],

    /** Whether the column has to stay as it is. */
    locked: (column: Column): boolean => lockOf(ready().columns, openColumns(), column) !== null,

    toggle(column: Column): void {
      if (!this.locked(column)) this.setVisible(column, !this.shows(column))
    },

    setVisible(column: Column, visible: boolean, { remember = true } = {}): void {
      const state = ready()
      if (visible ? state.columns[column] : !this.shows(column)) return
      if (!visible && this.locked(column)) {
        // Re-issue the current state so a column dragged shut springs back open.
        return model.getState().go({ ...state, columns: { ...state.columns } })
      }
      const columns = { ...state.columns, [column]: visible }
      model.getState().go({ ...state, columns })
      if (remember) {
        remembered = { ...remembered, [column]: visible }
        repository.storeColumns(remembered)
      }
    },

    /** Makes a column visible (e.g. opening a file brings the source back). */
    reveal(column: Column): void {
      this.setVisible(column, true)
    },

    /** Shows `view` in the files column, and that column if it is hidden. */
    showSidebar(sidebar: SidebarView): void {
      model.getState().go({ ...ready(), sidebar })
      this.reveal('files')
    },

    openDialog(kind: DialogKind, path: string | null = null): void {
      model.getState().go({ ...ready(), dialog: { kind, path, busy: false, error: null } })
    },

    /**
     * Runs a dialog's action: busy while it runs, closed when it returns null (unless
     * `keepOpen`: actions inside a dialog), kept open with the returned message otherwise.
     */
    async submitDialog(
      action: () => Promise<string | null>,
      { keepOpen = false } = {},
    ): Promise<void> {
      const before = ready().dialog
      if (!before || before.busy) return
      model.getState().go({ ...ready(), dialog: { ...before, busy: true, error: null } })
      const error = await action().catch((e: unknown) =>
        e instanceof Error ? e.message : String(e),
      )
      const now = ready()
      if (now.dialog?.kind !== before.kind) return // closed or replaced meanwhile
      const stay = error !== null || keepOpen
      model.getState().go({ ...now, dialog: stay ? { ...now.dialog, busy: false, error } : null })
    },

    closeDialog(): void {
      const state = ready()
      if (state.dialog) model.getState().go({ ...state, dialog: null })
    },
  }
}

export const workbenchIntents = createWorkbenchIntents({
  model: useWorkbench,
  repository: workbenchRepository,
  openColumns: () => columnsOf(kindOf(useDocument.getState().state)),
})
