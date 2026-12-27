import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { describe, expect, it } from 'vitest'
import { formulaSyntax } from './formula-syntax'

const { parser } = markdown({ base: markdownLanguage, extensions: formulaSyntax }).language

/** The blocks of a text, each as the name of its node and what it covers. */
function blocks(text: string): string[] {
  const found: string[] = []
  parser.parse(text).iterate({
    enter: ({ name, from, to }) => {
      if (name === 'Document' || name === 'Blockquote' || /List/.test(name)) return
      found.push(`${name} ${JSON.stringify(text.slice(from, to))}`)
      return false
    },
  })
  return found.filter((block) => !/^(Quote|List)Mark/.test(block))
}

describe('formulas on lines of their own', () => {
  it.each([
    [
      'are blocks',
      'a\n\n$$\nx\n\ny\n$$\n\nb',
      ['Paragraph "a"', 'Formula "$$\\nx\\n\\ny\\n$$"', 'Paragraph "b"'],
    ],
    [
      'end a paragraph',
      'a\n$$\nx\n$$\nb',
      ['Paragraph "a"', 'Formula "$$\\nx\\n$$"', 'Paragraph "b"'],
    ],
    ['go on to the end when they are not closed', '$$\nx\n', ['Formula "$$\\nx\\n"']],
    ['close with as many signs as they open with', '$$$\n$$\n$$$', ['Formula "$$$\\n$$\\n$$$"']],
    ['may be empty', '$$\n$$\na', ['Formula "$$\\n$$"', 'Paragraph "a"']],
    ['end with the quote they are in', '> $$\n> x\n\na', ['Formula "$$\\n> x"', 'Paragraph "a"']],
    ['can be in an item', '- $$\n  x\n  $$\n- a', ['Formula "$$\\n  x\\n  $$"', 'Paragraph "a"']],
    ['have no signs in their first line', '$$x$$\na', ['Paragraph "$$x$$\\na"']],
    ['have two signs at least', '$\nx\n$', ['Paragraph "$\\nx\\n$"']],
    ['are not code', '    $$\n    x', ['CodeBlock "$$\\n    x"']],
  ])('%s', (_name, text, expected) => {
    expect(blocks(text)).toEqual(expected)
  })

  it('mark their signs', () => {
    const marks: [number, number][] = []
    parser.parse('> $$\n> *x*\n> $$').iterate({
      enter: ({ name, from, to }) => {
        expect(name).not.toBe('Emphasis')
        if (name === 'FormulaMark') marks.push([from, to])
      },
    })
    expect(marks).toEqual([
      [2, 4],
      [13, 15],
    ])
  })
})
