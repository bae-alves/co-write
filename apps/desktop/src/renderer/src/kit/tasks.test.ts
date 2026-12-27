import type { Element } from 'hast'
import { describe, expect, it } from 'vitest'
import { eachElement } from './hast'
import { renderMarkdown } from './markdown'
import { toggledBox } from './tasks'

/** The checkboxes of the rendered document: source line, state and name. */
function boxes(markdown: string) {
  const found: Element[] = []
  eachElement(renderMarkdown(markdown), (element) => {
    if (element.tagName === 'input') found.push(element)
  })
  return found.map(({ properties: p }) => [p['dataTask'], p['checked'], p['ariaLabel']])
}

describe('task boxes', () => {
  it('know their source line, also when nested, loose or quoted', () => {
    const markdown = [
      '- [ ] one',
      '- [x] **two** words',
      '  - [ ] nested',
      '',
      'text',
      '',
      '1. [ ] loose',
      '',
      '2. [X] looser',
      '',
      '> - [ ] quoted',
    ].join('\n')
    expect(boxes(markdown)).toEqual([
      [1, false, 'one'],
      [2, true, 'two words'],
      [3, false, 'nested'],
      [7, false, 'loose'],
      [9, true, 'looser'],
      [11, false, 'quoted'],
    ])
  })

  it('know their line when the item starts on the line before', () => {
    expect(boxes('-\n  [ ] below')).toEqual([[2, false, 'below']])
  })

  it('are not made of other brackets', () => {
    expect(boxes('[ ] no list\n\n- [link](x)\n- \\[ ] escaped\n- `[ ]`')).toEqual([])
  })
})

describe('toggledBox', () => {
  it.each([
    ['- [ ] a', 3, 'x'],
    ['- [x] a', 3, ' '],
    ['* [X] a', 3, ' '],
    ['12. [ ] a', 5, 'x'],
    ['3) [ ] a', 4, 'x'],
    ['  - [ ] a', 5, 'x'],
    ['\t+ [ ] a', 4, 'x'],
    ['> - [ ] a', 5, 'x'],
    ['> > 1. [x] a', 8, ' '],
    ['- - [ ] a', 5, 'x'],
    ['  [ ] a', 3, 'x'],
    ['- [ ] a [ ] b', 3, 'x'],
  ])('changes the box in %j', (text, at, insert) => {
    expect(toggledBox(text)).toEqual({ at, insert })
  })

  it.each(['a [ ] b', '- a [ ]', '- [y] a', '- []', '-[ ] a', '', '- [link](x)', '- [ ](x)'])(
    'finds none in %j',
    (text) => {
      expect(toggledBox(text)).toBeNull()
    },
  )
})
