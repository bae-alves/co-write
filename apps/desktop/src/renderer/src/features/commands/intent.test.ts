// @vitest-environment jsdom
import { COMMANDS, type MenuCommand } from '@co-write/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { closeFile, createCommandIntents } from './intent'

function setup() {
  const run = Object.fromEntries(COMMANDS.map((c) => [c.id, vi.fn()])) as unknown as Record<
    MenuCommand,
    ReturnType<typeof vi.fn<() => void>>
  >
  let listener: ((command: MenuCommand) => void) | null = null
  let mouse: ((command: MenuCommand) => void) | null = null
  const stop = vi.fn(() => void (listener = null))
  const setFormatting = vi.fn()
  const intents = createCommandIntents({
    repository: {
      setFormatting,
      onMenuCommand: (next) => {
        listener = next
        return stop
      },
      onMouseCommand: (next) => {
        mouse = next
        return () => void (mouse = null)
      },
    },
    run,
  })
  return {
    intents,
    setFormatting,
    run,
    stop,
    choose: (command: MenuCommand) => listener?.(command),
    press: (command: MenuCommand) => mouse?.(command),
  }
}

describe('command intents', () => {
  it('runs the command it is given and no other', () => {
    const { intents, run } = setup()
    intents.dispatch('save')
    expect(run.save).toHaveBeenCalledOnce()
    expect(run['new-file']).not.toHaveBeenCalled()
  })

  it('tells the menus when there is something to format', () => {
    const { intents, setFormatting } = setup()
    intents.offerFormats(true)
    intents.offerFormats(false)
    expect(setFormatting.mock.calls).toEqual([[true], [false]])
  })

  it('runs commands chosen in the native menu or with the mouse until told to stop', () => {
    const { intents, run, stop, choose, press } = setup()
    const unlisten = intents.listen()
    choose('open-folder')
    expect(run['open-folder']).toHaveBeenCalledOnce()
    press('go-back')
    expect(run['go-back']).toHaveBeenCalledOnce()
    unlisten()
    press('go-back')
    expect(run['go-back']).toHaveBeenCalledOnce()
    expect(stop).toHaveBeenCalled()
    choose('open-folder')
    expect(run['open-folder']).toHaveBeenCalledOnce()
  })
})

describe('closeFile', () => {
  const close = vi.fn(async () => {})
  const closeWindow = vi.fn()
  beforeEach(() => {
    close.mockClear()
    closeWindow.mockClear()
  })

  it('closes the open file and keeps the window', async () => {
    await closeFile({ somethingOpen: () => true, close, closeWindow })
    expect(close).toHaveBeenCalledOnce()
    expect(closeWindow).not.toHaveBeenCalled()
  })

  it('closes the window when no file is open', async () => {
    await closeFile({ somethingOpen: () => false, close, closeWindow })
    expect(close).not.toHaveBeenCalled()
    expect(closeWindow).toHaveBeenCalledOnce()
  })
})
