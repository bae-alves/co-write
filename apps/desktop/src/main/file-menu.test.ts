import { describe, expect, it, vi } from 'vitest'
import { fileMenuTemplate, type FileMenuActions } from './file-menu'

function build(canChange = true) {
  const actions = {
    choose: vi.fn(),
    reveal: vi.fn(),
    copyPath: vi.fn(),
    copyRelativePath: vi.fn(),
  } satisfies FileMenuActions
  const template = fileMenuTemplate(canChange, actions)
  const choose = (label: string) =>
    (template.find((item) => item.label === label)?.click as unknown as () => void)()
  const names = template.map((item) => (item.type === 'separator' ? '|' : item.label))
  return { actions, choose, names }
}

describe('fileMenuTemplate', () => {
  it('offers what can be done with a file of the folder', () => {
    expect(build().names).toEqual([
      'Open',
      '|',
      'Reveal in File Manager',
      'Copy Path',
      'Copy Relative Path',
      '|',
      'Rename…',
      'Move to Trash',
    ])
  })

  it('does not offer to change a file that is open on its own', () => {
    expect(build(false).names).toEqual([
      'Open',
      '|',
      'Reveal in File Manager',
      'Copy Path',
      'Copy Relative Path',
    ])
  })

  it('leaves to the page what concerns its documents', () => {
    const { actions, choose } = build()
    for (const label of ['Open', 'Rename…', 'Move to Trash']) choose(label)
    expect(actions.choose.mock.calls).toEqual([['open'], ['rename'], ['trash']])
  })

  it('does the rest', () => {
    const { actions, choose } = build()
    choose('Reveal in File Manager')
    expect(actions.reveal).toHaveBeenCalledOnce()
    choose('Copy Path')
    expect(actions.copyPath).toHaveBeenCalledOnce()
    choose('Copy Relative Path')
    expect(actions.copyRelativePath).toHaveBeenCalledOnce()
    expect(actions.choose).not.toHaveBeenCalled()
  })
})
