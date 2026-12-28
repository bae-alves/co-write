import { FORMAT_COMMANDS, type FormatCommand, type MenuCommand } from '@co-write/shared'
import { documentIntents } from '@/features/document/intent'
import {
  canFormat,
  isOpen,
  isReadOnly,
  useDocument,
  useTabs,
  type DocumentState,
} from '@/features/document/model'
import { editorIntents } from '@/features/editor/intent'
import { exportIntents } from '@/features/export/intent'
import { usePreview } from '@/features/preview/model'
import { projectIntents } from '@/features/project/intent'
import { useProject, type Project } from '@/features/project/model'
import { quickOpenIntents } from '@/features/quick-open/intent'
import { searchIntents } from '@/features/search/intent'
import { settingsIntents } from '@/features/settings/intent'
import { workbenchIntents } from '@/features/workbench/intent'
import type { Column } from '@/features/workbench/model'
import { commandsRepository, type CommandsRepository } from './repository'

/** Undoes the open document, unless a text field (search, dialog) has focus. */
function history(action: 'undo' | 'redo') {
  return () => {
    if (document.activeElement?.matches('input, textarea')) document.execCommand(action)
    else documentIntents.binding()?.undoManager[action]()
  }
}

/** Ctrl+W: closes the shown tab (its unsaved edits stay as a draft), or else the window. */
export async function closeFile(deps: {
  somethingOpen(): boolean
  close(): Promise<void>
  closeWindow(): void
}): Promise<void> {
  if (deps.somethingOpen()) await deps.close()
  else deps.closeWindow()
}

/** What decides whether a command applies. */
export interface Situation {
  readonly document: DocumentState
  readonly project: Project
  /** Whether the preview shows a rendered document. */
  readonly page: boolean
  /** Whether there is anywhere to go back or forward to. */
  readonly places: { readonly back: boolean; readonly forward: boolean }
  /** How many documents are open. */
  readonly tabs: number
  /** Whether a column has to stay as it is. */
  readonly locked: (column: Column) => boolean
}

const FORMATS: ReadonlySet<MenuCommand> = new Set(FORMAT_COMMANDS.map(({ id }) => id))

/** Whether `command` would do anything now. */
export function applies(command: MenuCommand, situation: Situation): boolean {
  const { document, project, page, places, tabs, locked } = situation
  if (FORMATS.has(command)) return canFormat(document)
  switch (command) {
    case 'new-file':
      return project.tag === 'open' && project.file === null
    case 'find-in-files':
      return project.tag === 'open'
    case 'save':
    case 'save-as':
      return document.tag === 'local'
    case 'revert-file':
      return document.tag === 'local' && (document.dirty || document.diskChanged)
    case 'export-html':
    case 'export-pdf':
    case 'print':
      return page
    case 'undo':
    case 'redo':
    case 'replace':
      return isOpen(document) && !isReadOnly(document)
    case 'find':
    case 'go-to-line':
      return isOpen(document)
    case 'go-back':
      return places.back
    case 'go-forward':
      return places.forward
    case 'next-tab':
    case 'previous-tab':
      return tabs > 1
    case 'toggle-source':
      return !locked('source')
    case 'toggle-preview':
      return !locked('preview')
    default:
      return true
  }
}

export interface CommandsDeps {
  readonly repository: Omit<CommandsRepository, 'closeWindow'>
  readonly run: Record<MenuCommand, () => void>
  readonly situation: () => Situation
}

/** Routes the commands of the native menu and the mouse to the feature intents that handle them. No state of its own. */
export function createCommandIntents({ repository, run, situation }: CommandsDeps) {
  return {
    dispatch(command: MenuCommand): void {
      run[command]()
    },
    /** Whether the command would do anything now. */
    applies: (command: MenuCommand): boolean => applies(command, situation()),
    /** Whether there is a document to format. */
    offerFormats(on: boolean): void {
      repository.setFormatting(on)
    },
    listen(): () => void {
      const dispatch = (command: MenuCommand) => this.dispatch(command)
      const stops = [repository.onMenuCommand(dispatch), repository.onMouseCommand(dispatch)]
      return () => stops.forEach((stop) => stop())
    },
  }
}

const openTabs = (): number => {
  const { state } = useTabs.getState()
  return state.tag === 'open' ? state.tabs.length : 0
}

export const commandIntents = createCommandIntents({
  repository: commandsRepository,
  situation: () => ({
    document: useDocument.getState().state,
    project: useProject.getState().state,
    page: usePreview.getState().state.tag === 'rendered',
    places: documentIntents.places(),
    tabs: openTabs(),
    locked: (column) => workbenchIntents.locked(column),
  }),
  run: {
    'open-folder': () => void projectIntents.openFolder(),
    'open-file': () => void projectIntents.pickFile(),
    'new-file': () => workbenchIntents.openDialog('new-file'),
    save: () => void documentIntents.save(),
    'save-as': () => void projectIntents.saveFileAs(),
    'revert-file': () => void documentIntents.revert(),
    'export-html': () => void exportIntents.start('html'),
    'export-pdf': () => void exportIntents.start('pdf'),
    print: () => void exportIntents.start('print'),
    settings: () => workbenchIntents.openDialog('settings'),
    'close-file': () =>
      void closeFile({
        somethingOpen: () => useDocument.getState().state.tag !== 'empty',
        close: () => documentIntents.close(),
        closeWindow: () => commandsRepository.closeWindow(),
      }),
    undo: history('undo'),
    redo: history('redo'),
    find: () => editorIntents.run('find'),
    replace: () => editorIntents.run('replace'),
    'find-in-files': () => searchIntents.show(),
    'go-back': () => void documentIntents.back(),
    'go-forward': () => void documentIntents.forward(),
    'next-tab': () => documentIntents.cycle(1),
    'previous-tab': () => documentIntents.cycle(-1),
    'quick-open': () => quickOpenIntents.show(),
    'go-to-line': () => editorIntents.run('go-to-line'),
    ...(Object.fromEntries(
      FORMAT_COMMANDS.map(({ id }) => [id, () => editorIntents.run(id)]),
    ) as Record<FormatCommand, () => void>),
    'command-palette': () => workbenchIntents.openDialog('command-palette'),
    'toggle-files': () => workbenchIntents.toggle('files'),
    'toggle-source': () => workbenchIntents.toggle('source'),
    'toggle-preview': () => workbenchIntents.toggle('preview'),
    'show-outline': () => workbenchIntents.showSidebar('outline'),
    'toggle-wrap': () => settingsIntents.toggle('wrap'),
  },
})
