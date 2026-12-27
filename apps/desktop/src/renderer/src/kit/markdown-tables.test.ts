import { describe, expect, it } from 'vitest'
import { formatTable, insertTable } from './markdown-tables'
import { formatted } from './marked-state'

const lines = (...rows: string[]) => rows.join('\n')

describe('formatTable', () => {
  it.each<[string, string, string]>([
    [
      'lines the pipes up',
      lines('|a|long cell|', '|-|-|', '|¦b||'),
      lines('| a   | long cell |', '| --- | --------- |', '| ¦b   |           |'),
    ],
    [
      'keeps the alignment of columns',
      lines('|¦a|b|c|', '|:-|:-:|-:|', '|long|long|long|'),
      lines('| ¦a    |  b   |    c |', '| :--- | :--: | ---: |', '| long | long | long |'),
    ],
    [
      'gives columns room for their alignment',
      lines('|¦a|b|', '|:-:|-:|'),
      lines('|  ¦a  |   b |', '| :-: | --: |'),
    ],
    [
      'adds the pipes at the ends',
      lines('a | b¦', '--|--', '1 | 2'),
      lines('| a   | b¦   |', '| --- | --- |', '| 1   | 2   |'),
    ],
    [
      'adds cells that are missing',
      lines('|¦a|b|', '|-|-|', '|1|'),
      lines('| ¦a   | b   |', '| --- | --- |', '| 1   |     |'),
    ],
    [
      'keeps cells there are too many of',
      lines('|¦a|', '|-|', '|1|x|'),
      lines('| ¦a   |', '| --- |', '| 1   | x |'),
    ],
    [
      'doesn’t split at escaped pipes',
      lines('|¦a|', '|-|', '|x\\|y|', '|x\\\\|'),
      lines('| ¦a    |', '| ---- |', '| x\\|y |', '| x\\\\  |'),
    ],
    [
      'counts wide characters twice and marks not at all',
      lines('|¦日本|e\u0301|👩‍👩‍👧|', '|-|-|-|', '|abcd|abc|abc|'),
      lines('| ¦日本 | e\u0301   | 👩‍👩‍👧  |', '| ---- | --- | --- |', '| abcd | abc | abc |'),
    ],
    [
      'counts a sign shown as an emoji twice',
      lines('|¦❤\uFE0F|', '|-|', '|abcd|'),
      lines('| ¦❤\uFE0F   |', '| ---- |', '| abcd |'),
    ],
    [
      'fills a row that has only begun',
      lines('|¦a|b|', '|-|-|', '|'),
      lines('| ¦a   | b   |', '| --- | --- |', '|     |     |'),
    ],
    [
      'formats a table once for all cursors in it',
      lines('|¦a|¦b|', '|-|-|'),
      lines('| ¦a   | ¦b   |', '| --- | --- |'),
    ],
    [
      'leaves the signs of a quote and the space of an item',
      lines('> - |a|¦', '>   |-|', '>   |long|'),
      lines('> - | a    |¦', '>   | ---- |', '>   | long |'),
    ],
    [
      'formats all that are selected',
      lines('‹|a|', '|-|', '', 'text', '', '|b|', '|-|›'),
      lines('‹| a   |', '| --- |', '', 'text', '', '| b   |', '| --- |›'),
    ],
    [
      'drops the spaces that are too many',
      lines('|  ¦a      |b |', '|----------|:----|'),
      lines('| ¦a   | b   |', '| --- | :-- |'),
    ],
  ])('%s', (_name, before, after) => {
    expect(formatted(formatTable, before)).toBe(after)
  })

  it('does nothing outside of a table, or for one in order', () => {
    expect(formatted(formatTable, 'a¦\n\n|b|\n|-|')).toBeNull()
    expect(formatted(formatTable, '| a¦   |     |\n| --- | --- |')).toBeNull()
    expect(formatted(formatTable, '| a¦   |     |\n| --- | --: |')).toBeNull()
  })

  it('keeps the cursor at the end of the text it is in', () => {
    expect(formatted(formatTable, '|a¦|\n|-|\n|long|')).toBe('| a¦    |\n| ---- |\n| long |')
  })
})

describe('insertTable', () => {
  const table = '| ‹Column 1› | Column 2 |\n| -------- | -------- |\n|          |          |'

  it.each([
    ['fills an empty line', '¦', table],
    ['goes below the paragraph of the cursor', 'a¦\nb\n\nc', `a\nb\n\n${table}\n\nc`],
    ['goes below a list, not into it', '- a¦\n- b', `- a\n- b\n\n${table}`],
    ['stays in a quote', '> a¦', `> a\n>\n> ${table.replaceAll('\n', '\n> ')}`],
    ['keeps away from the text around it', 'a\n¦\nb', `a\n\n${table}\n\nb`],
  ])('%s', (_name, before, after) => {
    expect(formatted(insertTable, before)).toBe(after)
  })
})
