import { FORMAT_COMMANDS, type FormatCommand, type MenuCommand } from '@co-write/shared'
import { documentIntents } from '@/features/document/intent'
import { useDocument } from '@/features/document/model'
import { editorIntents } from '@/features/editor/intent'
import { exportIntents } from '@/features/export/intent'
import { projectIntents } from '@/features/project/intent'
import { quickOpenIntents } from '@/features/quick-open/intent'
import { searchIntents } from '@/features/search/intent'
import { settingsIntents } from '@/features/settings/intent'
import { workbenchIntents } from '@/features/workbench/intent'
import { commandsRepository, type CommandsRepository } from './repository'

/** Undoes the open document, unless a text field (search, dialog) has focus. */
function history(action: 'undo' | 'redo') {
  return () => {
    if (document.activeElement?.matches('input, textarea')) document.execCommand(action)
    else documentIntents.binding()?.undoManager[action]()
  }
}

/** Ctrl+W: closes the open file (its unsaved edits stay as a draft), or else the window. */
export async function closeFile(deps: {
  somethingOpen(): boolean
  close(): Promise<void>
  closeWindow(): void
}): Promise<void> {
  if (deps.somethingOpen()) await deps.close()
  else deps.closeWindow()
}

export interface CommandsDeps {
  readonly repository: Omit<CommandsRepository, 'closeWindow'>
  readonly run: Record<MenuCommand, () => void>
}

/** Routes the commands of the native menu and the mouse to the feature intents that handle them. No state of its own. */
export function createCommandIntents({ repository, run }: CommandsDeps) {
  return {
    dispatch(command: MenuCommand): void {
      run[command]()
    },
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

export const commandIntents = createCommandIntents({
  repository: commandsRepository,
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
    'quick-open': () => quickOpenIntents.show(),
    'go-to-line': () => editorIntents.run('go-to-line'),
    ...(Object.fromEntries(
      FORMAT_COMMANDS.map(({ id }) => [id, () => editorIntents.run(id)]),
    ) as Record<FormatCommand, () => void>),
    'toggle-files': () => workbenchIntents.toggle('files'),
    'toggle-source': () => workbenchIntents.toggle('source'),
    'toggle-preview': () => workbenchIntents.toggle('preview'),
    'show-outline': () => workbenchIntents.showSidebar('outline'),
    'toggle-wrap': () => settingsIntents.toggle('wrap'),
  },
})
