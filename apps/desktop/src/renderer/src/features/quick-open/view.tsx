import { FileImage, FileText, Users } from 'lucide-react'
import { Marked, Picker } from '@/components/ui/picker'
import { quickOpenIntents } from './intent'
import { useQuickOpen, type QuickOpenItem } from './model'

const ICONS = { text: FileText, image: FileImage, shared: Users } as const

function Item({ kind, label, detail, marks }: QuickOpenItem) {
  const Icon = ICONS[kind]
  return (
    <>
      <Icon className="text-muted-foreground" />
      <span className="truncate">
        <Marked text={label} marks={marks.label} />
      </span>
      <span className="truncate text-xs text-muted-foreground">
        <Marked text={detail} marks={marks.detail} />
      </span>
    </>
  )
}

/** Ctrl+P: goes to a file or shared document by some of its name. */
export function QuickOpenDialog({ onClose }: { onClose: () => void }) {
  const { query, items, selected } = useQuickOpen((s) => s.state)
  return (
    <Picker
      label="Go to file"
      placeholder="File name"
      query={query}
      items={items.map((item) => ({ id: item.id, content: <Item {...item} /> }))}
      selected={selected}
      empty={query ? 'Nothing matches.' : 'There is nothing to open yet.'}
      onQuery={quickOpenIntents.search}
      onMove={quickOpenIntents.move}
      onChoose={(index) =>
        void (index === undefined ? quickOpenIntents.choose() : quickOpenIntents.choose(index))
      }
      onClose={onClose}
    />
  )
}
