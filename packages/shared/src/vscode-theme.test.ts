import { describe, expect, it } from 'vitest'
import {
  MAX_THEME_BYTES,
  parseJsonc,
  parseVsCodeTheme,
  fileThemeName,
  themeName,
} from './vscode-theme'

describe('parseJsonc', () => {
  it.each([
    ['plain JSON', '{"a": [1, "b", null]}', { a: [1, 'b', null] }],
    ['line comments', '{ // one\n"a": 1 // two\n}// three', { a: 1 }],
    ['block comments', '/* one\n * two */{"a":/**/1}', { a: 1 }],
    ['commas at the end', '{"a": [1, 2, ],\n}', { a: [1, 2] }],
    ['a comma before a comment', '{"a": 1, // last\n /* really */ }', { a: 1 }],
    ['what looks like a comment in a text', '{"a": "http://b/*c*/"}', { a: 'http://b/*c*/' }],
    ['what looks like a last comma in a text', '{"a": "b,]", "c": ",}"}', { a: 'b,]', c: ',}' }],
    ['escaped quotes', '{"a": "\\"// \\\\", "b": 1, // c\n}', { a: '"// \\', b: 1 }],
    ['a byte order mark', '\ufeff{"a": 1}', { a: 1 }],
    ['Windows line ends', '{\r\n// one\r\n"a": 1,\r\n}', { a: 1 }],
  ])('reads %s', (_name, text, expected) => {
    expect(parseJsonc(text)).toEqual(expected)
  })

  it.each(['', '{', '{"a": 1,, }', '{"a": 1 /* open', '{"a": "open', '{"a": "\\', 'a', '{a: 1}'])(
    'refuses %j',
    (text) => expect(() => parseJsonc(text)).toThrow(),
  )

  it('does not join what a comment keeps apart', () => {
    expect(() => parseJsonc('[1/**/2]')).toThrow()
  })

  it.each([
    ['opened comments', '/*'],
    ['opened comments with text', '/* '],
    ['escaped quotes', '"\\"'],
    ['a text of escaped quotes', '\\"', '"'],
    ['quotes', '"'],
    ['lists', '['],
    ['commas', ', '],
    ['slashes', '/'],
    ['backslashes in a text', '\\', '"'],
  ])('is soon done with a whole file of %s', (_name, part, start = '') => {
    const text = (start + part.repeat(MAX_THEME_BYTES / part.length)).slice(0, MAX_THEME_BYTES)
    const began = performance.now()
    expect(() => parseJsonc(text)).toThrow()
    expect(performance.now() - began).toBeLessThan(1000)
  })
})

describe('parseVsCodeTheme', () => {
  const parse = (value: unknown) => parseVsCodeTheme(JSON.stringify(value))

  it('takes an empty include for none, as VS Code does', () => {
    expect(parseVsCodeTheme('{"include":""}').include).toBeUndefined()
  })

  it('keeps the name, type, include, colours and the colours of scopes', () => {
    expect(
      parse({
        $schema: 'vscode://schemas/color-theme',
        name: 'Rose',
        type: 'light',
        include: './base.json',
        semanticHighlighting: true,
        colors: { 'editor.background': '#FFF' },
        tokenColors: [
          { name: 'A', scope: 'comment', settings: { foreground: '#123456', fontStyle: 'italic' } },
        ],
      }),
    ).toEqual({
      name: 'Rose',
      type: 'light',
      include: './base.json',
      colors: { 'editor.background': '#FFF' },
      tokenColors: [{ scope: ['comment'], settings: { foreground: '#123456' } }],
    })
  })

  it('reads the scopes however they are written', () => {
    const scopesOf = (scope: unknown) =>
      parse({ tokenColors: [{ scope, settings: { foreground: '#fff' } }] }).tokenColors[0]?.scope
    expect(scopesOf('a')).toEqual(['a'])
    expect(scopesOf('a, b.c ,d e')).toEqual(['a', 'b.c', 'd e'])
    expect(scopesOf(['a', 'b, c'])).toEqual(['a', 'b', 'c'])
    expect(scopesOf(['a', 7, null, ' '])).toEqual(['a'])
  })

  it('leaves out rules that colour nothing', () => {
    const settings = { foreground: '#fff' }
    const tokenColors = [
      { settings },
      { scope: [], settings },
      { scope: 7, settings },
      { scope: 'a' },
      { scope: 'a', settings: null },
      { scope: 'a', settings: { fontStyle: 'bold' } },
      null,
      'a',
    ]
    expect(parse({ tokenColors }).tokenColors).toEqual([])
  })

  it('reads what VS Code writes for “Generate Color Theme From Current Settings”', () => {
    const text = `{
	"$schema": "vscode://schemas/color-theme",
	"type": "dark",
	"colors": {
		"editor.background": "#1e1e1e",
		//"editor.compositionBorder": "#ffffff",
		//"zen": null
	},
	"tokenColors": []
}`
    expect(parseVsCodeTheme(text)).toEqual({
      type: 'dark',
      colors: { 'editor.background': '#1e1e1e' },
      tokenColors: [],
    })
  })

  it.each(['#abc', '#ABCD', '#a1b2c3', '#A1B2C3d4'])('takes the colour %s', (color) => {
    expect(parse({ colors: { a: color } }).colors).toEqual({ a: color })
    const rule = { scope: ['a'], settings: { foreground: color } }
    expect(parse({ tokenColors: [rule] }).tokenColors).toEqual([rule])
  })

  it.each([
    '#fff;}body{display:none',
    '#fff</style><script>alert(1)</script>',
    'url(https://evil.example/x)',
    'var(--x)',
    'red',
    '#ggg',
    '#ff',
    '#fffff',
    '#fffffff',
    '#fff\n',
    ' #fff',
    '',
    7,
    null,
    ['#fff'],
    { toString: '#fff' },
  ])('drops the colour %j, and only that', (color) => {
    const theme = parse({
      colors: { bad: color, good: '#fff' },
      tokenColors: [
        { scope: 'bad', settings: { foreground: color } },
        { scope: 'good', settings: { foreground: '#fff' } },
      ],
    })
    expect(theme.colors).toEqual({ good: '#fff' })
    expect(theme.tokenColors.map(({ scope }) => scope)).toEqual([['good']])
  })

  it('takes nothing else for what it is not', () => {
    const empty = { colors: {}, tokenColors: [] }
    expect(parse({ name: 7, type: 'module', include: [], colors: [], tokenColors: 'x' })).toEqual(
      empty,
    )
    expect(parse({ colors: null, tokenColors: { scope: 'a' } })).toEqual(empty)
  })

  it('does not let a file reach the prototype of objects', () => {
    const theme = parseVsCodeTheme(
      '{"__proto__": {"polluted": 1}, "colors": {"__proto__": "#bad", "constructor": "#abc"}}',
    )
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
    expect(Object.getPrototypeOf({})).toBe(Object.prototype)
    expect(Object.getPrototypeOf(theme.colors)).toBe(Object.prototype)
  })

  it.each(['', 'nope', '[]', '"text"', 'null', '7'])('says that %j is no theme', (text) => {
    expect(() => parseVsCodeTheme(text)).toThrow('not a VS Code color theme')
  })

  it('reads its own output as the same theme', () => {
    const theme = parse({
      name: 'A',
      type: 'dark',
      colors: { a: '#fff' },
      tokenColors: [{ scope: 'a, b', settings: { foreground: '#fff' } }],
    })
    expect(parse(theme)).toEqual(theme)
  })
})

describe('names', () => {
  it('are the first that says anything, as one short line', () => {
    expect(themeName('Rose', 'file')).toBe('Rose')
    expect(themeName(undefined, ' \n', 'file')).toBe('file')
    expect(themeName('a\u0000b\nc\u202ed\u200b')).toBe('abcd')
    expect(themeName('🌹'.repeat(10_000))).toBe('🌹'.repeat(64))
    expect(themeName('\u0000')).toBe('Theme')
  })

  it.each([
    ['rose-color-theme.json', 'rose'],
    ['Rose.JSONC', 'Rose'],
    ['rose', 'rose'],
  ])('can be that of the file: %s', (file, name) => {
    expect(fileThemeName(file)).toBe(name)
  })
})
