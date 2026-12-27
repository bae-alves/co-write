import { useLayoutEffect } from 'react'
import { Marked, Picker } from '@/components/ui/picker'
import { paletteIntents } from './intent'
import { usePalette, type PaletteItem } from './model'

function Item({ label, menu, shortcut, marks }: PaletteItem) {
  return (
    <>
      <span className="truncate">
        <Marked text={label} marks={marks} />
      </span>
      <span className="truncate text-xs text-muted-foreground">{menu}</span>
      {shortcut && <kbd className="ml-auto shrink-0 font-sans text-xs">{shortcut}</kbd>}
    </>
  )
}

/** Ctrl+Shift+P: runs any command by some of its name. */
export function PaletteDialog({ onClose }: { onClose: () => void }) {
  const { query, items, selected } = usePalette((s) => s.state)
  // Before it is painted, or it would show what it did last for a moment.
  useLayoutEffect(() => paletteIntents.show(), [])
  return (
    <Picker
      label="Command"
      placeholder="Command"
      query={query}
      items={items.map((item) => ({
        id: item.id,
        content: <Item {...item} />,
        disabled: !item.enabled,
      }))}
      selected={selected}
      empty="No such command."
      onQuery={paletteIntents.search}
      onMove={paletteIntents.move}
      onChoose={(index) => paletteIntents.choose(index)}
      onClose={onClose}
    />
  )
}
