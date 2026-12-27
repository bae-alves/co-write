// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { commandsRepository } from './repository'

it('goes back and forward with the buttons that a mouse has for it', () => {
  const commands: string[] = []
  const stop = commandsRepository.onMouseCommand((command) => commands.push(command))
  const field = document.body.appendChild(document.createElement('p'))
  field.addEventListener('mouseup', (event) => event.stopPropagation())
  const release = (button: number) => {
    const event = new MouseEvent('mouseup', { button, bubbles: true, cancelable: true })
    field.dispatchEvent(event)
    return event.defaultPrevented
  }
  expect([0, 1, 2, 3, 4].map(release)).toEqual([false, false, false, true, true])
  expect(commands).toEqual(['go-back', 'go-forward'])
  stop()
  release(3)
  expect(commands).toHaveLength(2)
})
