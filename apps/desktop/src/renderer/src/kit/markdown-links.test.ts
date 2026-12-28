import { describe, expect, it } from 'vitest'
import { insertImage, insertLink } from './markdown-links'
import { formatted } from './marked-state'

describe('insertLink', () => {
  it.each([
    ['takes the selection for the text', 'see ‹the docs› now', 'see [the docs](¦) now'],
    ['takes an address for the address', '‹https://a.b/c›', '[¦](https://a.b/c)'],
    ['takes a mail address too', '‹a@b.c›', '[¦](mailto:a@b.c)'],
    ['begins an empty one', 'a ¦ b', 'a [¦]() b'],
    ['takes the word of the cursor', 'see do¦cs now', 'see [docs](¦) now'],
    ['leaves the spaces around the selection out', 'see‹ the docs ›now', 'see [the docs](¦) now'],
    ['keeps formats in the text', '‹a **b**›', '[a **b**](¦)'],
    ['keeps brackets from ending it', '‹a] b›', '[a\\] b](¦)'],
    ['leaves pairs of brackets alone', '‹a [b]›', '[a [b]](¦)'],
    ['wraps an address with brackets', '‹https://a.b/c)›', '[¦](<https://a.b/c)>)'],
    ['works at every cursor', '‹a› b ‹c›', '[a](¦) b [c](¦)'],
    ['selects the address of the link it is in', '[a¦](b/c.md "t")', '[a](‹b/c.md› "t")'],
    ['selects an address in angle brackets', '[a¦](<b c.md>)', '[a](<‹b c.md›>)'],
    ['selects the address of a link that is selected', '‹[a](b)›', '[a](‹b›)'],
    ['begins one right before another', '¦[a](b)', '[¦]()[a](b)'],
    ['begins one right after another', '[a](b)¦', '[a](b)[¦]()'],
    ['begins one after spaces', 'a‹  ›b', 'a  [¦]()b'],
    ['escapes a bracket that opens', '‹a [b›', '[a \\[b](¦)'],
    ['leaves escaped brackets alone', '‹a \\] b›', '[a \\] b](¦)'],
    ['escapes angle brackets', '‹https://a.b/<c>›', '[¦](<https://a.b/\\<c\\>>)'],
    [
      'takes an address with more behind it for the text',
      '‹https://a.b/c d›',
      '[https://a.b/c d](¦)',
    ],
    ['goes into the empty address of a link', '[a¦]()', '[a](¦)'],
  ])('%s', (_name, before, after) => {
    expect(formatted(insertLink, before)).toBe(after)
  })

  it.each([
    ['in code', '```\na¦\n```'],
    ['over several paragraphs', '‹a\n\nb›'],
    ['in inline code', '`a¦ b`'],
    ['around another link', '‹a [b](c)›'],
    ['over half of a link', '[a‹](b) c›'],
  ])('does nothing %s', (_name, text) => {
    expect(formatted(insertLink, text)).toBeNull()
  })
})

describe('insertImage', () => {
  it.each([
    ['takes the selection for the text', '‹a cat›', '![a cat](¦)'],
    ['takes the path of an image for the path', '‹img/a cat.png›', '![¦](<img/a cat.png>)'],
    ['takes the address of one', '‹https://a.b/c.svg?d›', '![¦](https://a.b/c.svg?d)'],
    ['begins an empty one', '¦', '![](¦)'],
    ['doesn’t take the word of the cursor', 'a¦b', 'a![](¦)b'],
    ['selects the address of the image it is in', '![a¦](b.png)', '![a](‹b.png›)'],
    ['can have an image in its text', '‹a ![b](c)›', '![a ![b](c)](¦)'],
    ['selects the address of the innermost one', '![a ![b¦](c)](d)', '![a ![b](‹c›)](d)'],
    ['can have a link in its text', '‹a [b](c)›', '![a [b](c)](¦)'],
    ['can be in a link', '[¦](b)', '[![](¦)](b)'],
  ])('%s', (_name, before, after) => {
    expect(formatted(insertImage, before)).toBe(after)
  })
})
