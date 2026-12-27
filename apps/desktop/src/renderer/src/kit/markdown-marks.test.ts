import { describe, expect, it } from 'vitest'
import { toggleMark, type Mark } from './markdown-marks'
import { formatted, markedState } from './marked-state'

const toggle = (mark: Mark, text: string) => formatted(toggleMark(mark), text)

describe('a selection', () => {
  it.each<[string, Mark, string, string]>([
    ['is made bold', 'strong', 'a ‹b› c', 'a **‹b›** c'],
    ['is made italic', 'emphasis', 'a ‹b› c', 'a *‹b›* c'],
    ['is struck through', 'strikethrough', 'a ‹b› c', 'a ~~‹b›~~ c'],
    ['is made code', 'code', 'a ‹b› c', 'a `‹b›` c'],
    ['is only marked where there is text', 'strong', 'a‹ b ›c', 'a‹ **b** ›c'],
    ['gets the mark inside a word', 'strong', 'un‹believ›able', 'un**‹believ›**able'],
    ['can be bold and italic', 'emphasis', '**‹b›**', '***‹b›***'],
    ['takes in what is bold already', 'strong', '‹a **b** c›', '**‹a b c›**'],
    ['takes in all of what it touches', 'strong', 'a **b ‹c** d›', 'a **b ‹c d›**'],
    ['is joined with what is next to it', 'strong', '**a**‹b›', '**a‹b›**'],
    ['is joined whatever the sign was', 'emphasis', '‹a _b_›', '*‹a b›*'],
    ['keeps code whole', 'strong', 'a `b ‹c` d›', 'a **`b ‹c` d›**'],
    ['never crosses another format', 'emphasis', 'a **b ‹c** d›', 'a ***b ‹c** d›*'],
    ['fits to the end of a format it cuts', 'strikethrough', '*i‹t*›', '*i~~‹t~~*›'],
    ['fits around a format it ends in the sign of', 'emphasis', 'a ‹b **c*›* d', 'a *‹b **c*›** d'],
    ['keeps a half selected link whole', 'strong', '‹a [l›ink](b)', '**‹a [l›ink](b)**'],
    ['may be a part of a link’s text', 'strong', '[a ‹b›](c)', '[a **‹b›**](c)'],
    ['leaves out punctuation signs can’t be next to', 'strong', '‹a.›b', '**‹a**.›b'],
    ['leaves it out at the start too', 'strong', 'a‹, b›', 'a‹, **b›**'],
    ['goes on to the end of a word if it must', 'strikethrough', '‹a **b**›c', '~~‹a **b**›c~~'],
    ['begins with the word if it must', 'strikethrough', 'a‹**b** c›', '~~a‹**b** c›~~'],
    ['leaves out a format it has only a sign of', 'emphasis', '‹a *›*b**', '*‹a* *›*b**'],
    ['leaves out one it begins in the sign of', 'emphasis', '**a*‹* b›', '**a*‹* *b›*'],
    ['leaves out a format right after it', 'emphasis', 'a‹b›**c**', 'a*‹b›***c**'],
    ['leaves out a link right after it', 'strong', 'a‹b›[c](d)', 'a**‹b›**[c](d)'],
    ['may begin with another format inside a word', 'emphasis', 'a‹**b**› c', 'a*‹**b**›* c'],
    ['may end with another format inside a word', 'emphasis', 'a ‹**b**›c', 'a *‹**b**›*c'],
    ['keeps links whole', 'strong', '[a](b‹c) d›', '**[a](b‹c) d›**'],
  ])('%s', (_name, mark, before, after) => {
    expect(toggle(mark, before)).toBe(after)
  })

  it.each<[string, Mark, string, string]>([
    ['of formatted text', 'strong', 'a **‹b›** c', 'a ‹b› c'],
    ['that has the marks in it', 'strong', 'a ‹**b**› c', 'a ‹b› c'],
    ['with other signs', 'emphasis', '_‹b›_', '‹b›'],
    ['in the other of two', 'strong', '***‹b›***', '*‹b›*'],
    ['of code', 'code', '`‹b›`', '‹b›'],
    ['of several parts, all formatted', 'strong', '‹**a** **b**›', '‹a b›'],
    ['in the middle', 'strong', '**a ‹b› c**', '**a** ‹b› **c**'],
    ['at the start', 'strong', '**‹a› b**', '‹a› **b**'],
    ['at the end', 'emphasis', '_a ‹b›_', '_a_ ‹b›'],
    ['in the middle of a word', 'strong', '**a‹b›c**', '**a**‹b›**c**'],
    ['of parts that begin outside of it', 'strong', '‹**a** **b› c**', '‹a b› **c**'],
    ['in the middle of code', 'code', '``a`b‹c›d``', '``a`b``‹c›``d``'],
    ['in a word whose signs only work around it', 'emphasis', '_a‹b› c_', '*a*‹b› *c*'],
  ])('loses the format %s', (_name, mark, before, after) => {
    expect(toggle(mark, before)).toBe(after)
  })

  it.each<[string, Mark, string, string]>([
    ['of paragraphs, each on its own', 'strong', 'a ‹b\n\nc› d', 'a **‹b**\n\n**c›** d'],
    ['of one paragraph over several lines', 'strong', '‹a\nb›', '**‹a\nb›**'],
    ['of a list, after its markers', 'strong', '‹- a\n1. b›', '‹- **a**\n1. **b›**'],
    ['of tasks, after their boxes', 'strong', '‹- [ ] a\n- [x] b›', '‹- [ ] **a**\n- [x] **b›**'],
    ['of headings', 'emphasis', '‹# a #\n\nb\n===›', '‹# *a* #\n\n*b*\n===›'],
    ['of quotes', 'strong', '‹> a\n> b›', '‹> **a\n> b›**'],
    ['of quotes, from a later line on', 'strong', '> a\n‹> b›', '> a\n‹> **b›**'],
    [
      'of table cells',
      'strong',
      '‹| a | b |\n| - | - |\n| c | |›',
      '‹| **a** | **b** |\n| - | - |\n| **c** | |›',
    ],
    [
      'but not of code blocks between',
      'strong',
      '‹a\n\n```\nb\n```\n›',
      '**‹a**\n\n```\nb\n```\n›',
    ],
    ['with what is missing in some', 'strong', '‹- **a**\n- b›', '‹- **a**\n- **b›**'],
    ['leaving what is formatted as it is', 'emphasis', '‹- _a_\n- b›', '‹- _a_\n- *b›*'],
    ['back to plain if all are formatted', 'strong', '‹- **a**\n- **b**›', '‹- a\n- b›'],
  ])('may span several blocks: %s', (_name, mark, before, after) => {
    expect(toggle(mark, before)).toBe(after)
  })

  it.each<[string, Mark, string]>([
    ['nothing but spaces', 'strong', 'a‹  ›b'],
    ['only code of a block', 'strong', '```\n‹a›\n```'],
    ['only indented code', 'emphasis', 'a\n\n    ‹b›'],
    ['a rule', 'strong', '‹---›'],
    ['only a formula', 'strong', '$$\n‹x›\n$$'],
  ])('is left alone if it is %s', (_name, mark, text) => {
    expect(toggle(mark, text)).toBeNull()
  })
})

describe('a cursor', () => {
  it.each<[string, Mark, string, string]>([
    ['formats its word', 'strong', 'one tw¦o three', 'one **tw¦o** three'],
    ['stays before the word', 'strong', '¦one', '**¦one**'],
    ['stays right after the word, to go on with it', 'strong', 'one¦', '**one¦**'],
    ['formats all of the code it is in', 'strong', '`a ¦ b`', '**`a ¦ b`**'],
    ['makes the format of its word plain', 'strong', 'a **b c¦c d** e', 'a b c¦c d e'],
    ['steps out of the format it is at the end of', 'strong', '**a¦** b', '**a**¦ b'],
    ['steps out of code', 'code', '`a¦`', '`a`¦'],
    ['begins a format between words', 'strong', 'a ¦ b', 'a **¦** b'],
    ['begins a format on an empty line', 'code', '¦', '`¦`'],
    ['begins a format in an empty item', 'emphasis', '- ¦', '- *¦*'],
    ['takes back what it began', 'strong', 'a **¦** b', 'a ¦ b'],
    ['takes back italic', 'emphasis', '*¦*', '¦'],
    ['takes back code', 'code', '`¦`', '¦'],
    ['takes back what looks like a fence', 'strikethrough', '~~¦~~', '¦'],
    ['adds italic to a bold it began', 'emphasis', '**¦**', '***¦***'],
    ['takes back the italic of both', 'emphasis', '***¦***', '**¦**'],
    ['takes back the bold of both', 'strong', '***¦***', '*¦*'],
  ])('%s', (_name, mark, before, after) => {
    expect(toggle(mark, before)).toBe(after)
  })

  it('does nothing in a code block or a formula', () => {
    expect(toggle('strong', '$$\nx¦\n$$')).toBeNull()
    expect(toggle('strong', '```\na¦b\n```')).toBeNull()
    expect(toggle('strong', '```\n¦\n```')).toBeNull()
    expect(toggle('strong', '```\na\n```¦')).toBeNull()
  })
})

describe('several cursors', () => {
  it('format their words together', () => {
    expect(toggle('strong', 'o¦ne two th¦ree')).toBe('**o¦ne** two **th¦ree**')
  })

  it('format a word they share only once', () => {
    expect(toggle('strong', 'o¦n¦e')).toBe('**o¦n¦e**')
    expect(toggle('strong', '**o¦n¦e**')).toBe('o¦n¦e')
  })

  it('all format if one of them is not formatted yet', () => {
    expect(toggle('strong', '‹a› **‹b›**')).toBe('**‹a›** **‹b›**')
  })

  it('share one format where they meet', () => {
    expect(toggle('strong', '‹a›‹b›')).toBe('**‹a›‹b›**')
  })

  it('may be mixed with selections', () => {
    expect(toggle('emphasis', 'a ¦ b ‹c›')).toBe('a *¦* b *‹c›*')
  })
})

it('keeps the direction of a selection', () => {
  const state = markedState('a b').update({ selection: { anchor: 3, head: 2 } }).state
  const { anchor, head } = state.update(toggleMark('strong')(state)!).state.selection.main
  expect([anchor, head]).toEqual([5, 4])
})

describe('code', () => {
  it('may have backticks in it', () => {
    expect(toggle('code', '‹a`b›')).toBe('``‹a`b›``')
    expect(toggle('code', '‹`a›')).toBe('`` ‹`a› ``')
    expect(toggle('code', '‹a``b`c›')).toBe('```‹a``b`c›```')
  })

  it('may end in punctuation before a letter', () => {
    expect(toggle('code', '‹a.›b')).toBe('`‹a.›`b')
  })

  it('doesn’t mind the backticks after it', () => {
    expect(toggle('code', '‹a `b`› `d`')).toBe('`‹a b›` `d`')
  })

  it('loses the spaces that kept its backticks apart', () => {
    expect(toggle('code', '`` ‹`a› ``')).toBe('‹`a›')
  })

  it('takes in the code it touches', () => {
    expect(toggle('code', '‹a `b` c›')).toBe('`‹a b c›`')
  })
})

describe('twice', () => {
  it.each<[Mark, string]>([
    ['strong', 'a ‹b c› d'],
    ['emphasis', 'one tw¦o three'],
    ['strikethrough', '‹- a\n- b›'],
    ['code', 'a ‹b›'],
    ['strong', '‹> a\n> b›'],
    ['strong', 'a ¦ b'],
  ])('is back at the start (%s, %j)', (mark, text) => {
    expect(toggle(mark, toggle(mark, text)!)).toBe(text)
  })
})
