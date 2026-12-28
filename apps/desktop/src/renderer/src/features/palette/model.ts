import type { MenuCommand } from '@co-write/shared'
import { createDfaModel } from '@/kit/dfa'

export interface PaletteItem {
  readonly id: MenuCommand
  readonly label: string
  /** Where it is in the menu bar. */
  readonly menu: string
  readonly shortcut: string | null
  /** The characters of the label that match the query. */
  readonly marks: readonly number[]
  /** Whether it would do anything now. */
  readonly enabled: boolean
}

/** What the list shows. Whether it is up is for the workbench to say, as for every dialog. */
export interface Palette {
  readonly tag: 'list'
  readonly query: string
  readonly items: readonly PaletteItem[]
  /** Index of the item that Enter runs. */
  readonly selected: number
}

/**
 *   list ⟲ (shown, query, selection)
 */
export const usePalette = createDfaModel<Palette>(
  { tag: 'list', query: '', items: [], selected: 0 },
  { list: ['list'] },
)
