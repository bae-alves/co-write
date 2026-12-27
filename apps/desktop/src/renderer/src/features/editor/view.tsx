import type { TextKind } from '@co-write/shared'
import type { ReactNode } from 'react'
import { isOpen, useDocument } from '@/features/document/model'
import { useSettings } from '@/features/settings/model'
import { workbenchIntents } from '@/features/workbench/intent'
import { grammarOfFile } from '@/kit/highlight'
import { editorIntents } from './intent'
import { useEditor } from './model'

const LANGUAGES: Readonly<Record<Exclude<TextKind, 'text'>, string>> = {
  markdown: 'Markdown',
  mermaid: 'Mermaid',
  plantuml: 'PlantUML',
  svg: 'SVG',
  rtf: 'RTF',
}

const languageOf = (kind: TextKind, name: string): string =>
  kind === 'text' ? (grammarOfFile(name)?.name ?? 'Plain text') : LANGUAGES[kind]

const WORDS_PER_MINUTE = 200

export const readingMinutes = (words: number): number => Math.ceil(words / WORDS_PER_MINUTE)

/** `1 word`, `1,234 words`. */
const count = (n: number, noun: string) => `${n.toLocaleString('en')} ${noun}${n === 1 ? '' : 's'}`

function StatusButton({
  title,
  onClick,
  children,
}: {
  title: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button type="button" title={title} className="hover:text-foreground" onClick={onClick}>
      {children}
    </button>
  )
}

/** Status bar: where the cursor is, how long the text is, and how the editor is set up. */
export function EditorStatusView() {
  const editor = useEditor((s) => s.state)
  const language = useDocument(({ state }) =>
    isOpen(state) ? languageOf(state.kind, state.title) : LANGUAGES.markdown,
  )
  const { insertSpaces, tabSize } = useSettings((s) => s.state.settings)
  if (editor.tag === 'detached') return null
  const selection = [
    ...(editor.cursors > 1 ? [`${editor.cursors} cursors`] : []),
    ...(editor.selected > 0 ? [`${editor.selected.toLocaleString('en')} selected`] : []),
  ]
  return (
    <div className="flex shrink-0 items-center gap-3 whitespace-nowrap tabular-nums">
      <StatusButton title="Go to line" onClick={() => editorIntents.run('go-to-line')}>
        Ln {editor.line}, Col {editor.col}
      </StatusButton>
      {selection.length > 0 && <span>{selection.join(', ')}</span>}
      <span title={count(editor.chars, 'character')}>
        {count(editor.words, 'word')}
        {editor.words > 0 && ` · ~${readingMinutes(editor.words)} min`}
      </span>
      <span>{language}</span>
      <StatusButton
        title="Change the indentation"
        onClick={() => workbenchIntents.openDialog('settings')}
      >
        {insertSpaces ? `Spaces: ${tabSize}` : `Tab size: ${tabSize}`}
      </StatusButton>
    </div>
  )
}
