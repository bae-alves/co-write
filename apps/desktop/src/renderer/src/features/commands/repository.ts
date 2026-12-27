import type { MenuCommand } from '@co-write/shared'
import { desktopApi } from '@/server/repository'

export interface CommandsRepository {
  /** Native menu items (and their accelerators) chosen by the user. */
  onMenuCommand(listener: (command: MenuCommand) => void): () => void
  /** What the extra buttons of a mouse are for, as `MouseEvent.button` counts them. */
  onMouseCommand(listener: (command: MenuCommand) => void): () => void
  /** Whether the menus offer the formats. */
  setFormatting(on: boolean): void
  closeWindow(): void
}

const MOUSE_COMMANDS: Readonly<Record<number, MenuCommand>> = { 3: 'go-back', 4: 'go-forward' }

export const commandsRepository: CommandsRepository = {
  onMenuCommand: (listener) => desktopApi()?.onMenuCommand(listener) ?? (() => {}),
  onMouseCommand(listener) {
    const release = (event: MouseEvent) => {
      const command = MOUSE_COMMANDS[event.button]
      if (!command) return
      event.preventDefault()
      listener(command)
    }
    window.addEventListener('mouseup', release, { capture: true })
    return () => window.removeEventListener('mouseup', release, { capture: true })
  },
  setFormatting: (on) => void desktopApi()?.setFormatting(on),
  closeWindow: () => window.close(),
}
