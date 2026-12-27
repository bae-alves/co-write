import { workbenchIntents } from '@/features/workbench/intent'
import type { EditorCommand, EditorHandle, Place } from '@/kit/editor-handle'
import { countWords } from '@/kit/words'
import { schedule, type Schedule } from '@/kit/schedule'
import { useEditor } from './model'

export interface EditorDeps {
  readonly model: typeof useEditor
  readonly countWords: (text: string) => number
  /** Makes the source column visible. True if it was hidden, so it can only take the focus later. */
  readonly showSource: () => boolean
  readonly schedule: Schedule
}

const COUNT_DELAY_MS = 250

/** The way to the open editor for everything outside it: menus, status bar, outline, search. */
export function createEditorIntents({ model, countWords, showSource, schedule }: EditorDeps) {
  let current: EditorHandle | null = null
  let cancelCount: (() => void) | null = null

  const size = (editor: EditorHandle) => {
    const text = editor.text()
    return { words: countWords(text), chars: text.length }
  }

  const count = () => {
    cancelCount = null
    const state = model.getState().state
    if (current && state.tag === 'attached') model.getState().go({ ...state, ...size(current) })
  }

  const stopCounting = () => {
    cancelCount?.()
    cancelCount = null
  }

  /** Runs `action` on the open editor, once its column is visible. */
  const withEditor = (action: (editor: EditorHandle) => void) => {
    const editor = current
    if (!editor) return
    const run = () => {
      if (current === editor) action(editor)
    }
    if (showSource()) schedule(run, 0)
    else run()
  }

  return {
    /** An editor opened. Returns the function that detaches it again. */
    attach(editor: EditorHandle): () => void {
      stopCounting()
      current = editor
      model.getState().go({ tag: 'attached', ...editor.position(), ...size(editor) })
      return () => {
        if (current !== editor) return
        stopCounting()
        current = null
        model.getState().go({ tag: 'detached' })
      }
    },

    /** Another document is shown from now on. Its editor attaches itself when it is there. */
    detach(): void {
      stopCounting()
      current = null
      if (model.getState().state.tag === 'attached') model.getState().go({ tag: 'detached' })
    },

    /** The cursors moved or (`text`) the text changed. Words are counted once typing pauses. */
    changed({ text }: { readonly text: boolean }): void {
      const state = model.getState().state
      if (!current || state.tag !== 'attached') return
      model.getState().go({ ...state, ...current.position() })
      if (!text) return
      stopCounting()
      cancelCount = schedule(count, COUNT_DELAY_MS)
    },

    run(command: EditorCommand): void {
      withEditor((editor) => editor.run(command))
    },

    revealLine(line: number, match?: Place['match']): void {
      withEditor((editor) => editor.revealLine(line, match))
    },

    /** Runs `change`, which replaces the text, and leaves the cursor on the line it is on. */
    keepLine(change: () => void): void {
      const line = current?.position().line
      change()
      if (line !== undefined) current?.revealLine(line)
    },

    /** Moves the cursor along with the preview. Does not show the source if it is hidden. */
    placeCursor(line: number): void {
      current?.placeCursor(line)
    },

    /** Keeps the source next to the preview. Does not show it if it is hidden. */
    scrollToLine(line: number): void {
      current?.scrollToLine(line)
    },

    /** Ticks or unticks a task if its line still reads `text`. False if nothing changed. */
    toggleTask(line: number, text: string): boolean {
      return current?.toggleTask(line, text) ?? false
    },

    focus(): void {
      withEditor((editor) => editor.focus())
    },
  }
}

export const editorIntents = createEditorIntents({
  model: useEditor,
  countWords,
  showSource: () => {
    const hidden = !workbenchIntents.shows('source')
    if (hidden) workbenchIntents.reveal('source')
    return hidden
  },
  schedule,
})
