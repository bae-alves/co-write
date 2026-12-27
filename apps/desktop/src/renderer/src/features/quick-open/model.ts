import { createDfaModel } from '@/kit/dfa'

export interface QuickOpenItem {
  readonly id: string
  readonly kind: 'text' | 'image' | 'shared'
  readonly label: string
  /** Where it is. */
  readonly detail: string
  /** The characters that match the query. */
  readonly marks: { readonly label: readonly number[]; readonly detail: readonly number[] }
}

/** What the list shows. Whether it is up is for the workbench to say, as for every dialog. */
export interface QuickOpen {
  readonly tag: 'list'
  readonly query: string
  readonly items: readonly QuickOpenItem[]
  /** Index of the item that Enter opens. */
  readonly selected: number
}

/**
 *   list ⟲ (shown, query, selection)
 */
export const useQuickOpen = createDfaModel<QuickOpen>(
  { tag: 'list', query: '', items: [], selected: 0 },
  { list: ['list'] },
)
