import type { MenuCommand } from '@co-write/shared'
import { desktopApi } from '@/server/repository'

export interface CommandsRepository {
  /** Native menu items (and their accelerators) chosen by the user. */
  onMenuCommand(listener: (command: MenuCommand) => void): () => void
  /** Whether the menus offer the formats. */
  setFormatting(on: boolean): void
  closeWindow(): void
}

export const commandsRepository: CommandsRepository = {
  onMenuCommand: (listener) => desktopApi()?.onMenuCommand(listener) ?? (() => {}),
  setFormatting: (on) => void desktopApi()?.setFormatting(on),
  closeWindow: () => window.close(),
}
