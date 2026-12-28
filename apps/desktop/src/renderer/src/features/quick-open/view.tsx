import { Users } from 'lucide-react'
import { FileIcon } from '@/components/file-icon'
import { Marked, Picker } from '@/components/ui/picker'
import { quickOpenIntents } from './intent'
import { useQuickOpen, type QuickOpenItem } from './model'

function Item({ kind, id, label, detail, marks }: QuickOpenItem) {
  return (
    <>
      {kind === 'shared' ? <Users className="text-muted-foreground" /> : <FileIcon path={id} />}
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
