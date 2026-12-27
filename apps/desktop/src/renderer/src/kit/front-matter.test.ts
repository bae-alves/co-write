import { describe, expect, it } from 'vitest'
import { flatFields } from './front-matter'

describe('flatFields', () => {
  it('reads simple key: value lines in order', () => {
    expect(flatFields('title: My notes\ndate: 2026-12-27\ndraft: true')).toEqual([
      ['title', 'My notes'],
      ['date', '2026-12-27'],
      ['draft', 'true'],
    ])
  })

  it.each([
    [
      'quotes',
      `a: "x: y"\nb: 'z'`,
      [
        ['a', 'x: y'],
        ['b', 'z'],
      ],
    ],
    ['colons in values', 'url: https://example.org', [['url', 'https://example.org']]],
    ['inline lists', 'tags: [a, b]', [['tags', '[a, b]']]],
    [
      'empty values',
      'title:\nx: 1',
      [
        ['title', ''],
        ['x', '1'],
      ],
    ],
    ['comments and blank lines', '# note\n\na: 1', [['a', '1']]],
    [
      'keys with dashes, dots and spaces',
      'last-mod: 1\na.b: 2\nmy key: 3',
      [
        ['last-mod', '1'],
        ['a.b', '2'],
        ['my key', '3'],
      ],
    ],
  ])('copes with %s', (_name, yaml, fields) => {
    expect(flatFields(yaml)).toEqual(fields)
  })

  it.each([
    ['nested values', 'author:\n  name: Ana'],
    ['block lists', 'tags:\n  - a\n  - b'],
    ['unindented lists', 'tags:\n- a'],
    ['block text', 'summary: |\n  long'],
    ['folded text', 'summary: >-\n  long'],
    ['something else entirely', 'just text'],
    ['nothing', ''],
  ])('gives up on %s', (_name, yaml) => {
    expect(flatFields(yaml)).toBeNull()
  })
})
