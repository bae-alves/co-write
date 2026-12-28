import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface PickerItem {
  readonly id: string
  readonly content: ReactNode
  /** Shown, but not to be had now. */
  readonly disabled?: boolean
}

/**
 * A field with a list below it, to find something by typing and take it with the keyboard. Fully
 * controlled by its caller, like `Dialog`. Gives the focus back to where it was when it goes.
 */
export function Picker({
  label,
  placeholder,
  query,
  items,
  selected,
  empty,
  onQuery,
  onMove,
  onChoose,
  onClose,
}: {
  label: string
  placeholder: string
  query: string
  items: readonly PickerItem[]
  /** Index of the item that Enter takes. */
  selected: number
  /** Shown instead of a list without items. */
  empty: string
  onQuery: (query: string) => void
  onMove: (by: number) => void
  /** With the index of an item that was clicked, or without one for the selected item. */
  onChoose: (index?: number) => void
  onClose: () => void
}) {
  const id = useId()
  const optionId = (index: number) => `${id}-${index}`
  const [focused] = useState(() => document.activeElement)
  const current = useRef<HTMLLIElement>(null)

  useEffect(() => {
    return () => {
      if (focused instanceof HTMLElement && focused.isConnected) focused.focus()
    }
  }, [focused])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest' })
  }, [selected, items])

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-[10vh]"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="flex max-h-[60vh] w-[min(560px,calc(100vw-32px))] flex-col rounded-lg bg-raised p-2 shadow-2xl shadow-black/40"
      >
        <input
          role="combobox"
          aria-label={label}
          aria-expanded="true"
          aria-controls={id}
          aria-activedescendant={items.length > 0 ? optionId(selected) : undefined}
          autoFocus
          spellCheck={false}
          placeholder={placeholder}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => {
            // Enter also accepts a character that an input method is composing.
            if (event.nativeEvent.isComposing) return
            if (event.key === 'ArrowDown') onMove(1)
            else if (event.key === 'ArrowUp') onMove(-1)
            else if (event.key === 'Enter') onChoose()
            else return
            event.preventDefault()
          }}
          className="h-8 shrink-0 rounded-md bg-input px-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:ring-1 focus:ring-ring focus:outline-none"
        />
        {items.length === 0 ? (
          <p className="px-2.5 pt-3 pb-1.5 text-xs text-muted-foreground">{empty}</p>
        ) : (
          <ul id={id} role="listbox" aria-label={label} className="mt-2 overflow-y-auto">
            {items.map((item, index) => (
              <li
                key={item.id}
                id={optionId(index)}
                ref={index === selected ? current : undefined}
                role="option"
                aria-selected={index === selected}
                aria-disabled={item.disabled || undefined}
                onMouseDown={(event) => event.preventDefault()} // the field keeps the focus
                onClick={() => onChoose(index)}
                className={cn(
                  'flex h-7 cursor-pointer items-center gap-2 rounded-md px-2.5 text-[13px] text-subtle-foreground [&_svg]:size-3.5 [&_svg]:shrink-0',
                  index === selected ? 'bg-primary/20 text-foreground' : 'hover:bg-surface/60',
                  item.disabled && 'cursor-default opacity-45',
                )}
              >
                {item.content}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** `text` with the characters at `marks` standing out. */
export function Marked({ text, marks }: { text: string; marks: readonly number[] }) {
  return [...marks, text.length].map((at, index) => (
    <span key={at}>
      {text.slice(index === 0 ? 0 : marks[index - 1]! + 1, at)}
      {at < text.length && (
        <mark className="bg-transparent font-semibold text-primary">{text.charAt(at)}</mark>
      )}
    </span>
  ))
}
