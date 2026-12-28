import { describe, expect, it } from 'vitest'
import {
  addRule,
  setHeading,
  toggleCodeBlock,
  toggleList,
  toggleMathBlock,
  toggleQuote,
  toggleTasksDone,
} from './markdown-blocks'
import { formatted, markedState } from './marked-state'

describe('setHeading', () => {
  it.each<[string, number, string, string]>([
    ['makes a heading of a line', 2, 'a¦b', '## a¦b'],
    ['begins one on an empty line', 1, '¦', '# ¦'],
    ['changes the level', 3, '# a¦', '### a¦'],
    ['makes a paragraph again', 0, '## a¦ ##', 'a¦'],
    ['formats every selected line with text', 2, '‹a\n\nb›', '## ‹a\n\n## b›'],
    ['leaves out a line the selection only ends before', 1, '‹a\n›b', '# ‹a\n›b'],
    ['works in lists and quotes', 1, '> - a¦', '> - # a¦'],
    ['works at every cursor', 1, 'a¦\nb\nc¦', '# a¦\nb\n# c¦'],
    ['replaces an underline', 3, 'a¦\n===\n\nb', '### a¦\n\nb'],
    ['takes the underline off', 0, 'a¦\n---\nb', 'a¦\nb'],
    ['joins the lines of an underlined heading', 4, 'a\nb¦\n===', '#### a b¦'],
    ['joins them once if all are selected', 4, '‹a\nb›\n===', '#### ‹a b›'],
    ['counts the underline as a part of it', 0, 'a\n=¦==', 'a¦'],
  ])('%s', (_name, level, before, after) => {
    expect(formatted(setHeading(level), before)).toBe(after)
  })

  it.each([
    ['the level it has', 2, '## a¦'],
    ['the level its underline gives it', 2, 'a¦\n---'],
    ['code', 1, '```\n¦a\n```'],
    ['a table', 1, '| a¦ |\n| - |'],
    ['a rule', 1, '¦***'],
    ['a formula', 1, '$$\n¦x\n$$'],
    ['a formula that isn’t closed', 1, '$$\n\n¦x'],
    ['a task, which can’t be one', 1, '- [ ] a¦'],
  ])('does nothing for %s', (_name, level, text) => {
    expect(formatted(setHeading(level), text)).toBeNull()
  })
})

describe('toggleList', () => {
  it.each<[string, 'bullet' | 'ordered' | 'task', string, string]>([
    ['makes items of lines', 'bullet', '‹a\n\nb›', '- ‹a\n\n- b›'],
    ['numbers them', 'ordered', '‹a\nb›', '1. ‹a\n2. b›'],
    ['makes tasks of them', 'task', 'a¦', '- [ ] a¦'],
    ['begins a list on an empty line', 'bullet', '¦', '- ¦'],
    ['works in a quote', 'bullet', '> a¦', '> - a¦'],
    ['works at every cursor', 'bullet', 'a¦\nb\nc¦', '- a¦\nb\n- c¦'],
    ['turns off', 'bullet', '‹- a\n* b›', '‹a\nb›'],
    ['turns numbers off', 'ordered', '‹1. a\n2) b›', '‹a\nb›'],
    ['turns tasks off', 'task', '‹- [ ] a\n- [x] b›', '‹a\nb›'],
    ['turns an empty item off', 'bullet', '- ¦', '¦'],
    ['is on for all if one isn’t in yet', 'bullet', '‹- a\nb›', '‹- a\n- b›'],
    ['changes bullets to numbers', 'ordered', '‹- a\n- b›', '‹1. a\n2. b›'],
    ['changes numbers to bullets', 'bullet', '‹1. a\n2. b›', '‹- a\n- b›'],
    ['makes tasks of items', 'task', '‹- a\n1. b›', '‹- [ ] a\n1. [ ] b›'],
    ['makes items of tasks', 'bullet', '- [x] a¦', '- a¦'],
    ['goes on with the numbers above', 'ordered', '1. a\n2. b\nc¦', '1. a\n2. b\n3. c¦'],
    ['goes on with the signs above', 'ordered', '1) a\nb¦', '1) a\n2) b¦'],
    ['goes on with the bullets above', 'bullet', '* a\nb¦', '* a\n* b¦'],
    ['renumbers what follows', 'ordered', '1. a\nb¦\n2. c\n\n3. d', '1. a\n2. b¦\n3. c\n\n4. d'],
    [
      'numbers nested items by themselves',
      'ordered',
      '‹- a\n  - b\n  - c\n- d›',
      '‹1. a\n   1. b\n   2. c\n2. d›',
    ],
    [
      'moves what is in an item along',
      'ordered',
      '- a¦\n  - b\n\n  c\n- d',
      '1. a¦\n   - b\n\n   c\n- d',
    ],
    ['moves it back', 'bullet', '1. a¦\n   - b', '- a¦\n  - b'],
    ['leaves lines with less space alone', 'ordered', '- a¦\nb', '1. a¦\nb'],
    ['keeps the lines of an item together', 'ordered', '‹- a\n  b\n- c›', '‹1. a\n   b\n2. c›'],
    ['makes an item of a line in an item', 'bullet', '- a\n  b¦', '- a\n  - b¦'],
    [
      'keeps an item it takes out apart from the list',
      'bullet',
      '- a\n- b¦\n- c',
      '- a\n\nb¦\n- c',
    ],
    ['keeps the numbers after it a list', 'ordered', '1. a\n2. b¦\n3. c', '1. a\n\nb¦\n\n3. c'],
    ['does so below all of the item', 'ordered', '1. a¦\n\n   b\n2. c', 'a¦\n\nb\n\n2. c'],
    ['needs no space below a nested item', 'ordered', '1. a¦\n   - b\n2. c', 'a¦\n- b\n2. c'],
    ['does so in a quote', 'bullet', '> - a\n> - b¦', '> - a\n>\n> b¦'],
    ['needs no more space where there is some', 'bullet', '- a\n\n- b¦', '- a\n\nb¦'],
    ['keeps it apart from the end of a longer item', 'bullet', '- a\n  b\n- c¦', '- a\n  b\n\nc¦'],
    ['keeps it apart from a quote', 'bullet', '> - a\n- b¦', '> - a\n\nb¦'],
    ['needs no space above a new list', 'ordered', '1. a¦\n1. b', 'a¦\n1. b'],
    ['begins at one below a quoted list', 'ordered', '> 1. a\n\nb¦', '> 1. a\n\n1. b¦'],
    [
      'begins at one in every item',
      'ordered',
      '1. a\n   1. b\n2. c\n   d¦',
      '1. a\n   1. b\n2. c\n   1. d¦',
    ],
    ['goes on from the number it begins with', 'ordered', '‹3. a\nb›', '‹3. a\n4. b›'],
    ['moves a quote in an item along', 'ordered', '- a¦\n  > b', '1. a¦\n   > b'],
    ['moves the lines of a quoted item', 'ordered', '> - a¦\n>   > b', '> 1. a¦\n>    > b'],
    [
      'moves nested lines as often as needed',
      'ordered',
      '‹- a\n  - b›\n    c',
      '‹1. a\n   1. b›\n      c',
    ],
    ['needs one space after a marker', 'task', '-   a¦\n    b', '- [ ] a¦\n  b'],
    ['keeps what is done', 'task', '‹- [x] a\nb›', '‹- [x] a\n- [ ] b›'],
    ['begins bullets below numbers', 'bullet', '1. a\nb¦', '1. a\n- b¦'],
    [
      'renumbers past nested items',
      'ordered',
      '1. a\nb¦\n   - x\n2. c',
      '1. a\n2. b¦\n   - x\n3. c',
    ],
    ['renumbers tasks', 'ordered', '1. a\nb¦\n2. [ ] c', '1. a\n2. b¦\n3. [ ] c'],
    [
      'leaves the numbers below a quote alone',
      'ordered',
      '1. a\nb¦\n\n> q\n\n4. c',
      '1. a\n2. b¦\n\n> q\n\n4. c',
    ],
    ['numbers ten items', 'ordered', '9. a\nb¦\n   c', '9. a\n10. b¦\n   c'],
  ])('%s', (_name, kind, before, after) => {
    expect(formatted(toggleList(kind), before)).toBe(after)
  })

  it.each(['```\n¦a\n```', '¦---', '¦* * *', '| a¦ |\n| - |', '$$\nx¦\n$$', 'a¦\n===', 'a\n=¦=='])(
    'does nothing in %j',
    (text) => {
      expect(formatted(toggleList('bullet'), text)).toBeNull()
    },
  )
})

it('leaves the lines alone that are in the list already', () => {
  const state = markedState('‹- a\nb›')
  const changed: number[] = []
  state
    .update(toggleList('bullet')(state)!)
    .changes.iterChangedRanges((from) => void changed.push(from))
  expect(changed).toEqual([4])
})

describe('toggleTasksDone', () => {
  it.each([
    ['- [ ] a¦', '- [x] a¦'],
    ['> 1. [X] a¦', '> 1. [ ] a¦'],
    ['‹- [ ] a\ntext\n- [x] b›', '‹- [x] a\ntext\n- [x] b›'],
    ['‹- [x] a\n- [x] b›', '‹- [ ] a\n- [ ] b›'],
  ])('%j becomes %j', (before, after) => {
    expect(formatted(toggleTasksDone, before)).toBe(after)
  })

  it('does nothing without tasks', () => {
    expect(formatted(toggleTasksDone, '- a¦')).toBeNull()
  })
})

describe('toggleQuote', () => {
  it.each([
    ['quotes a paragraph', 'a\nb¦\n\nc', '> a\n> b¦\n\nc'],
    ['begins a quote on an empty line', 'a\n\n¦', 'a\n\n> ¦'],
    ['quotes all that is selected', '‹a\n\n- b\n›\nc', '> ‹a\n>\n> - b\n›\nc'],
    ['leaves out empty lines around it', '‹\na\n\n›b', '‹\n> a\n\n›b'],
    ['takes several quotes off', '‹> a\n\n> b›', '‹a\n\nb›'],
    ['quotes a whole code block', '```\na¦\n```', '> ```\n> a¦\n> ```'],
    ['quotes a whole formula', '$$\nx¦\n$$', '> $$\n> x¦\n> $$'],
    ['takes the quote off', '> a\n> b¦', 'a\nb¦'],
    ['takes it off a paragraph with lines that lack the sign', '> a\nb¦', 'a\nb¦'],
    ['takes only the outer one off', '> > a¦', '> a¦'],
    ['takes one paragraph out', '> a\n>\n> b¦', '> a\n>\nb¦'],
    ['quotes quoted text too if some isn’t', '‹> a\n\nb›', '> ‹> a\n>\n> b›'],
    ['works at every cursor', 'a¦\n\nb¦', '> a¦\n\n> b¦'],
  ])('%s', (_name, before, after) => {
    expect(formatted(toggleQuote, before)).toBe(after)
  })
})

describe('toggleCodeBlock', () => {
  it.each([
    ['begins on an empty line, ready for the language', 'a\n\n¦', 'a\n\n```¦\n\n```'],
    ['puts selected lines in', '‹a\nb›\nc', '```¦\na\nb\n```\nc'],
    ['puts the line of the cursor in', 'a¦', '```¦\na\n```'],
    ['stays in a quote', '> a\n> ‹b›', '> a\n> ```¦\n> b\n> ```'],
    ['stays in an item', '- a¦', '- ```¦\n  a\n  ```'],
    ['takes in a whole list', '‹- a\n- b›', '```¦\n- a\n- b\n```'],
    ['goes once around a line with several cursors', 'a¦b¦', '```¦\nab\n```'],
    [
      'goes around code selected with other text',
      '```\n‹a\n```\n\nb›',
      '````¦\n```\na\n```\n\nb\n````',
    ],
    [
      'is on for all if a cursor isn’t in one yet',
      'a¦\n\n```\nb¦\n```',
      '```¦\na\n```\n\n````¦\n```\nb\n```\n````',
    ],
    ['goes as far in as the line with the least space', '‹  a\nb›', '```¦\n  a\nb\n```'],
    ['keeps the spaces that make a tree', '‹a\n  b›', '```¦\na\n  b\n```'],
    ['has a fence longer than those in it', '‹a\n```\nb\n```›', '````¦\na\n```\nb\n```\n````'],
    ['has more backticks than the text', 'a ‹```` b›', '`````¦\na ```` b\n`````'],
    ['never cuts a formula in two', 'a‹\n\n$$›\nx\n$$', '```¦\na\n\n$$\nx\n$$\n```'],
    ['works at every cursor', 'a¦\n\nb¦', '```¦\na\n```\n\n```¦\nb\n```'],
  ])('%s', (_name, before, after) => {
    expect(formatted(toggleCodeBlock, before)).toBe(after)
  })

  it('takes the fence off again', () => {
    expect(formatted(toggleCodeBlock, 'x\n\n```js\na¦\nb\n```\n\ny')).toBe('x\n\na¦\nb\n\ny')
    expect(formatted(toggleCodeBlock, '> ```¦\n> a\n> ```')).toBe('> ¦a')
    expect(formatted(toggleCodeBlock, '```¦\n\n```')).toBe('¦')
    expect(formatted(toggleCodeBlock, 'a\n```¦')).toBe('a\n¦')
    expect(formatted(toggleCodeBlock, '> ```js¦\n> ```')).toBe('> ¦')
    expect(formatted(toggleCodeBlock, '- ```\n    a¦\n  ```')).toBe('-   a¦')
    expect(formatted(toggleCodeBlock, 'a\n\n```\nb¦')).toBe('a\n\nb¦')
  })
})

describe('toggleMathBlock', () => {
  it.each([
    ['begins on an empty line', '¦', '$$\n¦\n$$'],
    ['puts selected lines in', '‹x\ny›', '$$\n‹x\ny›\n$$'],
    ['stays in an item', '- x¦', '- $$\n  x¦\n  $$'],
    ['is taken off again', '$$\nx¦\n$$', 'x¦'],
    ['is taken off when empty', '$$\n¦\n$$', '¦'],
    [
      'is not taken for the text between two',
      '$$\nx\n$$\na¦\n$$\ny\n$$',
      '$$\nx\n$$\n$$\na¦\n$$\n$$\ny\n$$',
    ],
  ])('%s', (_name, before, after) => {
    expect(formatted(toggleMathBlock, before)).toBe(after)
  })
})

describe('addRule', () => {
  it.each([
    ['fills an empty line', 'a\n\n¦', 'a\n\n---\n¦'],
    ['goes below the paragraph, never making a heading of it', 'a¦b\nc', 'ab\nc\n\n---\n¦'],
    ['goes below a list, not into it', '- a¦\n- b', '- a\n- b\n\n---\n¦'],
    ['goes there once for two cursors in it', 'a¦\nb¦', 'a\nb\n\n---\n¦'],
    ['keeps away from the text above', 'a\n¦', 'a\n\n---\n¦'],
    ['goes after code, not into it', '```\na¦\n```', '```\na\n```\n\n---\n¦'],
    ['stays in a quote', '> a¦', '> a\n>\n> ---\n> ¦'],
  ])('%s', (_name, before, after) => {
    expect(formatted(addRule, before)).toBe(after)
  })
})
