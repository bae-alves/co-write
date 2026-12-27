import { COMMANDS, type CommandSpec, type MenuCommand } from '@co-write/shared'
import { commandIntents } from '@/features/commands/intent'
import { workbenchIntents } from '@/features/workbench/intent'
import { fuzzyMatch } from '@/kit/fuzzy'
import { schedule, type Schedule } from '@/kit/schedule'
import { usePalette, type PaletteItem } from './model'

export interface PaletteDeps {
  readonly model: typeof usePalette
  readonly applies: (command: MenuCommand) => boolean
  readonly dispatch: (command: MenuCommand) => void
  readonly closeDialog: () => void
  readonly schedule: Schedule
}

const menuOf = ({ menu, submenu }: CommandSpec): string => {
  const name = `${menu.charAt(0).toUpperCase()}${menu.slice(1)}`
  return submenu ? `${name} › ${submenu}` : name
}

/** Every command by name, those that don't apply greyed out. */
export function createPaletteIntents(deps: PaletteDeps) {
  const { model } = deps
  let commands: readonly Omit<PaletteItem, 'marks'>[] = []

  const list = (query: string): void => {
    const items = commands
      .flatMap((command) => {
        const match = fuzzyMatch(query, command.label)
        return match ? [{ match, item: { ...command, marks: match.positions } }] : []
      })
      .sort((a, b) => b.match.score - a.match.score)
      .map(({ item }) => item)
    const selected = Math.max(
      0,
      items.findIndex(({ enabled }) => enabled),
    )
    model.getState().go({ tag: 'list', query, items, selected })
  }

  return {
    show(): void {
      commands = (COMMANDS as readonly (CommandSpec & { id: MenuCommand })[])
        .filter(({ id }) => id !== 'command-palette')
        .map((command) => ({
          id: command.id,
          label: command.label,
          menu: menuOf(command),
          shortcut: command.accelerator ?? null,
          enabled: deps.applies(command.id),
        }))
      list('')
    },

    search(query: string): void {
      list(query)
    },

    /** Moves the selection down, or up; past one end it goes on at the other. */
    move(by: number): void {
      const { state } = model.getState()
      const count = state.items.length
      if (count === 0) return
      model.getState().go({ ...state, selected: (state.selected + by + count) % count })
    },

    /** Runs the command at `index`, or else the selected one. */
    choose(index = model.getState().state.selected): void {
      const item = model.getState().state.items[index]
      if (!item?.enabled) return
      deps.closeDialog()
      // Once the focus is back where it was: that is what many commands are about.
      deps.schedule(() => deps.dispatch(item.id), 0)
    },
  }
}

export const paletteIntents = createPaletteIntents({
  model: usePalette,
  applies: (command) => commandIntents.applies(command),
  dispatch: (command) => commandIntents.dispatch(command),
  closeDialog: () => workbenchIntents.closeDialog(),
  schedule,
})
