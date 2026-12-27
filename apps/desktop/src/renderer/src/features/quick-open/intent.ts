import {
  fileKind,
  isTextKind,
  type DocRef,
  type DocumentSummary,
  type FileNode,
} from '@co-write/shared'
import { documentIntents } from '@/features/document/intent'
import { useDocument } from '@/features/document/model'
import { projectIntents } from '@/features/project/intent'
import { useProject } from '@/features/project/model'
import { sharedDocsIntents } from '@/features/shared-docs/intent'
import { useSharedDocs } from '@/features/shared-docs/model'
import { workbenchIntents } from '@/features/workbench/intent'
import { filePaths } from '@/kit/file-tree'
import { fuzzyMatch } from '@/kit/fuzzy'
import { useQuickOpen, type QuickOpenItem } from './model'

export interface QuickOpenDeps {
  readonly model: typeof useQuickOpen
  readonly files: () => readonly FileNode[]
  readonly shared: () => readonly DocumentSummary[]
  /** What was opened last, the latest first. */
  readonly recent: () => readonly DocRef[]
  /** What is open now. */
  readonly open: () => DocRef | null
  readonly openFile: (path: string) => Promise<void>
  readonly openShared: (doc: DocumentSummary) => Promise<void>
  readonly showDialog: () => void
  readonly closeDialog: () => void
}

/** More than anyone looks through: typing on is quicker. */
const MAX_ITEMS = 50

interface Entry extends Omit<QuickOpenItem, 'marks'> {
  /** What a query is looked for in. */
  readonly text: string
  open(): Promise<void>
}

const idOf = (ref: DocRef): string => (ref.kind === 'local' ? ref.path : `shared:${ref.docId}`)

/** Finds and opens a file of the project or a shared document by typing some of its name. */
export function createQuickOpenIntents(deps: QuickOpenDeps) {
  const { model } = deps
  /** Everything there is to open, in the order it is offered in. */
  let entries: readonly Entry[] = []
  let shown: readonly Entry[] = []

  const allEntries = (): Entry[] => {
    const files = filePaths(deps.files()).map((path): Entry => {
      const name = path.lastIndexOf('/') + 1
      return {
        id: path,
        kind: isTextKind(fileKind(path)) ? 'text' : 'image',
        label: path.slice(name),
        detail: path.slice(0, Math.max(name - 1, 0)),
        text: path,
        open: () => deps.openFile(path),
      }
    })
    const shared = deps.shared().map((doc): Entry => ({
      id: idOf({ kind: 'remote', docId: doc.id }),
      kind: 'shared',
      label: doc.title,
      detail: 'Shared',
      text: doc.title,
      open: () => deps.openShared(doc),
    }))
    // What is open comes after the rest of the recent ones: Enter right away goes back to the last.
    const open = deps.open()
    const isOpen = (id: string) => open !== null && id === idOf(open)
    const recent = deps.recent().map(idOf)
    const order = [...recent.filter((id) => !isOpen(id)), ...recent.filter(isOpen)]
    const rank = ({ id }: Entry) => (order.includes(id) ? order.indexOf(id) : order.length)
    return [...files, ...shared].sort((a, b) => rank(a) - rank(b))
  }

  const list = (query: string): void => {
    const found = entries
      .flatMap((entry) => {
        const match = fuzzyMatch(query, entry.text)
        return match ? [{ entry, match }] : []
      })
      .sort((a, b) => b.match.score - a.match.score)
      .slice(0, MAX_ITEMS)
    shown = found.map(({ entry }) => entry)
    model.getState().go({
      tag: 'list',
      query,
      selected: 0,
      items: found.map(({ entry: { id, kind, label, detail, text }, match: { positions } }) => {
        const name = text.length - label.length
        return {
          id,
          kind,
          label,
          detail,
          marks: {
            label: positions.filter((at) => at >= name).map((at) => at - name),
            detail: positions.filter((at) => at < name - 1),
          },
        }
      }),
    })
  }

  return {
    show(): void {
      entries = allEntries()
      list('')
      deps.showDialog()
    },

    search(query: string): void {
      list(query)
    },

    /** Moves the selection down, or up; past one end it goes on at the other. */
    move(by: number): void {
      const { state } = model.getState()
      const count = state.items.length
      if (count > 0)
        model.getState().go({ ...state, selected: (state.selected + by + count) % count })
    },

    /** Opens the item at `index`, or else the selected one. */
    async choose(index = model.getState().state.selected): Promise<void> {
      const entry = shown[index]
      if (!entry) return
      deps.closeDialog()
      await entry.open()
    },
  }
}

export const quickOpenIntents = createQuickOpenIntents({
  model: useQuickOpen,
  files: () => {
    const { state } = useProject.getState()
    return state.tag === 'open' ? state.tree : []
  },
  shared: () => {
    const { state } = useSharedDocs.getState()
    return state.tag === 'hidden' ? [] : state.docs
  },
  recent: () => documentIntents.recentlyOpened(),
  open: () => {
    const { state } = useDocument.getState()
    return 'ref' in state ? state.ref : null
  },
  openFile: (path) => projectIntents.openFile(path),
  openShared: (doc) => sharedDocsIntents.open(doc),
  showDialog: () => workbenchIntents.openDialog('quick-open'),
  closeDialog: () => workbenchIntents.closeDialog(),
})
