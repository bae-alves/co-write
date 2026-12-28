import type { FileMenuChoice } from '@co-write/shared'
import type { MenuItemConstructorOptions } from 'electron'
import { separated } from './menu'

export interface FileMenuActions {
  /** Something the page does, as it concerns the documents it has open. */
  choose(choice: FileMenuChoice): void
  reveal(): void
  copyPath(): void
  copyRelativePath(): void
}

/** The right-click menu of a listed file. A file that is open on its own can't be changed. */
export const fileMenuTemplate = (
  canChange: boolean,
  actions: FileMenuActions,
): MenuItemConstructorOptions[] =>
  separated([
    [{ label: 'Open', click: () => actions.choose('open') }],
    [
      { label: 'Reveal in File Manager', click: () => actions.reveal() },
      { label: 'Copy Path', click: () => actions.copyPath() },
      { label: 'Copy Relative Path', click: () => actions.copyRelativePath() },
    ],
    canChange
      ? [
          { label: 'Rename…', click: () => actions.choose('rename') },
          { label: 'Move to Trash', click: () => actions.choose('trash') },
        ]
      : [],
  ])
