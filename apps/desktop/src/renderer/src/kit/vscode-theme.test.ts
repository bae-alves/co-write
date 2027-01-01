import { describe, expect, it } from 'vitest'
import wolfRoseDark from '@/themes/wolfrose-dark.json?raw'
import { contrast, distance } from './color'
import { COLOR_TOKENS, themeFromVsCode, type ThemeColors } from './vscode-theme'

type Colors = Record<string, unknown>
const BASE: Colors = { 'editor.background': '#101010', 'editor.foreground': '#e0e0e0' }

const themeOf = (theme: object, name = 'file') => themeFromVsCode(JSON.stringify(theme), name)
/** The colors of a theme that says no more than `colors` and a background and foreground. */
const colorsOf = (colors: Colors, tokenColors: unknown = []): ThemeColors =>
  themeOf({ colors: { ...BASE, ...colors }, tokenColors }).colors
const rule = (scope: unknown, foreground: unknown) => ({ scope, settings: { foreground } })

it('makes of WolfRose what co-write has always looked like', () => {
  expect(themeFromVsCode(wolfRoseDark, 'x')).toEqual({
    name: 'WolfRose Dark',
    dark: true,
    colors: {
      background: '#1d0f14',
      surface: '#26171c',
      raised: '#35262b',
      foreground: '#f6dce2',
      'subtle-foreground': '#a78992',
      'muted-foreground': '#695b5f',
      primary: '#ffb0cb',
      'primary-hover': '#ff83b3',
      'primary-foreground': '#1d0f14',
      destructive: '#f1a59c',
      success: '#a8e6b0',
      warning: '#e7af55',
      info: '#85c3ce',
      link: '#5ea9c8',
      'link-active': '#85c3ce',
      input: '#26171c',
      ring: '#ffb0cb',
      selection: '#ffb0cb33',
      scrollbar: '#695b5f55',
      'scrollbar-hover': '#695b5f88',
      'syntax-comment': '#695b5f',
      'syntax-punctuation': '#a78992',
      'syntax-string': '#e7af55',
      'syntax-keyword': '#f1a59c',
      'syntax-type': '#ffb0cb',
      'syntax-function': '#5ea9c8',
      'syntax-variable': '#85c3ce',
      'syntax-constant': '#c4a7e7',
      'syntax-inserted': '#a8e6b0',
      // What headings, bold, italics, code and lists had before they had colors of their own.
      'markup-heading': '#ffb0cb',
      'markup-strong': '#ffb0cb',
      'markup-emphasis': '#c4a7e7',
      'markup-code': '#e7af55',
      'markup-list': '#f1a59c',
    },
  })
})

describe('a theme that says little', () => {
  it.each([
    ['dark', '#101010', '#e0e0e0', true],
    ['light', '#fafafa', '#202020', false],
  ])('still gets every color, if it is %s', (_name, background, foreground, dark) => {
    const theme = themeOf({
      colors: { 'editor.background': background, 'editor.foreground': foreground },
    })
    expect(theme.dark).toBe(dark)
    expect(Object.keys(theme.colors).sort()).toEqual([...COLOR_TOKENS].sort())
    for (const color of Object.values(theme.colors)) {
      expect(color).toMatch(/^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/)
    }
    const { colors } = theme
    for (const text of ['subtle-foreground', 'muted-foreground', 'primary', 'link'] as const) {
      expect(contrast(colors[text], colors.background)).toBeGreaterThan(2.5)
    }
    expect(distance(colors.surface, colors.background)).toBeGreaterThan(4)
    expect(colors['syntax-string']).toBe(foreground)
    expect(contrast(colors['primary-foreground'], colors.primary)).toBeGreaterThan(3)
  })

  it.each([
    ['dark', '#1e1e1e', true],
    ['hc', '#1e1e1e', true],
    ['light', '#ffffff', false],
    ['hcLight', '#ffffff', false],
  ])('has the background VS Code gives it, if its type is %s', (type, background, dark) => {
    const theme = themeOf({ type, colors: {} })
    expect(theme.colors.background).toBe(background)
    expect(theme.dark).toBe(dark)
    expect(contrast(theme.colors.foreground, background)).toBeGreaterThan(7)
  })
})

it('goes by the background, not by what the file calls itself', () => {
  expect(themeOf({ type: 'dark', colors: { 'editor.background': '#fff' } }).dark).toBe(false)
  expect(themeOf({ type: 'light', colors: { 'editor.background': '#000' } }).dark).toBe(true)
})

describe('the colors of the window', () => {
  it.each([
    ['surface', 'sideBar.background', 'editorGroupHeader.tabsBackground'],
    ['raised', 'dropdown.background', 'quickInput.background'],
    ['raised', 'editorWidget.background', 'menu.background'],
    ['foreground', 'editor.foreground', 'foreground'],
    ['subtle-foreground', 'descriptionForeground', 'editorLineNumber.activeForeground'],
    ['muted-foreground', 'input.placeholderForeground', 'tab.inactiveForeground'],
    ['muted-foreground', 'tab.inactiveForeground', 'editorLineNumber.foreground'],
    ['primary', 'activityBarBadge.background', 'button.background'],
    ['primary', 'focusBorder', 'textLink.foreground'],
    ['destructive', 'errorForeground', 'editorError.foreground'],
    ['destructive', 'editorError.foreground', 'terminal.ansiRed'],
    ['success', 'terminal.ansiGreen', 'gitDecoration.addedResourceForeground'],
    ['warning', 'editorWarning.foreground', 'terminal.ansiYellow'],
    ['info', 'editorInfo.foreground', 'terminal.ansiCyan'],
    ['link', 'textLink.foreground', 'terminal.ansiBlue'],
    ['link-active', 'textLink.activeForeground', 'textLink.foreground'],
    ['ring', 'focusBorder', 'activityBarBadge.background'],
  ] as const)('%s is %s, or else %s', (token, first, second) => {
    const both = {
      ...BASE,
      'editor.foreground': undefined,
      [first]: '#90c0f0',
      [second]: '#f0c090',
    }
    expect(themeOf({ colors: both }).colors[token]).toBe('#90c0f0')
    expect(themeOf({ colors: { ...both, [first]: undefined } }).colors[token]).toBe('#f0c090')
    expect(themeOf({ colors: { ...both, [first]: 'red' } }).colors[token]).toBe('#f0c090')
    expect(themeOf({ colors: { ...both, [first]: '#90c0f000' } }).colors[token]).toBe('#f0c090')
  })

  it('puts see-through colors on the background, as nothing else is behind them', () => {
    expect(colorsOf({ 'sideBar.background': '#ffffff80' }).surface).toBe('#888888')
    expect(colorsOf({ 'editor.background': '#00000080' }).background).toBe('#000000')
  })

  it('leaves a selection and the scrollbars see-through', () => {
    const colors = colorsOf({
      'editor.selectionBackground': '#FFB0CB33',
      'scrollbarSlider.background': '#1234',
      'scrollbarSlider.hoverBackground': '#12345678',
    })
    expect(colors.selection).toBe('#ffb0cb33')
    expect(colors.scrollbar).toBe('#11223344')
    expect(colors['scrollbar-hover']).toBe('#12345678')
  })

  it('makes menus and dialogs stand out, if the theme does not', () => {
    const colors = colorsOf({
      'sideBar.background': '#181818',
      'dropdown.background': '#101010',
      'quickInput.background': '#191919',
    })
    expect(distance(colors.raised, colors.background)).toBeGreaterThan(8)
    expect(distance(colors.raised, colors.surface)).toBeGreaterThan(8)
    expect(
      colorsOf({ 'dropdown.background': '#101010', 'menu.background': '#404040' }).raised,
    ).toBe('#404040')
  })

  it('makes text fields stand out from the dialog they are in', () => {
    const colors = { 'sideBar.background': '#181818', 'dropdown.background': '#303030' }
    expect(colorsOf({ ...colors, 'input.background': '#505050' }).input).toBe('#505050')
    expect(colorsOf({ ...colors, 'input.background': '#313131' }).input).toBe('#181818')
  })

  it('takes an accent that can be seen', () => {
    const colors = { 'activityBarBadge.background': '#181830', 'button.background': '#4090ff' }
    expect(colorsOf(colors).primary).toBe('#4090ff')
  })

  it('writes on the accent in what can be read there', () => {
    const on = (badge: string, text: string) =>
      colorsOf({ 'activityBarBadge.background': badge, 'activityBarBadge.foreground': text })
    expect(on('#007acc', '#ffffff')['primary-foreground']).toBe('#ffffff')
    const { primary, 'primary-foreground': text } = on('#ffb0cb', '#f8f8f2')
    expect(contrast(primary, text)).toBeGreaterThan(4.5)
  })

  it('only takes the hover color of buttons that have the accent', () => {
    const colors = { 'button.background': '#4090FF', 'button.hoverBackground': '#70b0ff' }
    expect(colorsOf(colors)['primary-hover']).toBe('#70b0ff')
    const other = colorsOf({ ...colors, 'activityBarBadge.background': '#ff9040' })
    expect(other.primary).toBe('#ff9040')
    expect(other['primary-hover']).not.toBe('#70b0ff')
    expect(distance(other['primary-hover'], other.primary)).toBeGreaterThan(8)
  })
})

describe('the colors of scopes', () => {
  const keyword = (...rules: unknown[]) => colorsOf({}, rules)['syntax-keyword']

  it.each([
    ['syntax-comment', 'comment'],
    ['syntax-punctuation', 'punctuation'],
    ['syntax-string', 'string'],
    ['syntax-keyword', 'keyword'],
    ['syntax-type', 'entity.name.type'],
    ['syntax-type', 'support.type'],
    ['syntax-function', 'entity.name.function'],
    ['syntax-function', 'support.function'],
    ['syntax-variable', 'variable'],
    ['syntax-constant', 'constant.numeric'],
    ['syntax-constant', 'constant.language'],
    ['syntax-inserted', 'markup.inserted'],
    ['markup-heading', 'markup.heading'],
    ['markup-heading', 'entity.name.section'],
    ['markup-strong', 'markup.bold'],
    ['markup-emphasis', 'markup.italic'],
    ['markup-code', 'markup.inline.raw'],
    ['markup-list', 'markup.list'],
    ['markup-list', 'markup.list.unnumbered'],
  ] as const)('%s is what %s has', (token, scope) => {
    expect(colorsOf({}, [rule(scope, '#ABCDEF')])[token]).toBe('#abcdef')
  })

  it('takes the rule that says it most exactly, wherever it is', () => {
    expect(keyword(rule('keyword', '#111'), rule('keyword.control', '#222'))).toBe('#222222')
    expect(keyword(rule('keyword.control', '#222'), rule('keyword', '#111'))).toBe('#222222')
  })

  it('takes the later one of two that say the same', () => {
    expect(keyword(rule('keyword', '#111'), rule(['a', 'keyword'], '#222'))).toBe('#222222')
  })

  it('goes by whole words', () => {
    expect(keyword(rule('key', '#111'), rule('keyword.contr', '#222'))).toBe('#e0e0e0')
  })

  it('leaves out rules for one place only', () => {
    expect(keyword(rule('keyword', '#111'), rule('source.css keyword.control', '#222'))).toBe(
      '#111111',
    )
  })

  it('leaves the text of lists alone if it says nothing of them', () => {
    expect(colorsOf({}, [rule('keyword', '#111111')])['markup-list']).toBe('#e0e0e0')
  })

  it('has headings, bold, italics and code follow the code if it says nothing of them', () => {
    const colors = colorsOf({}, [
      rule('entity.name.type', '#111111'),
      rule('constant.numeric', '#222222'),
      rule('string', '#333333'),
    ])
    expect(colors['markup-heading']).toBe('#111111')
    expect(colors['markup-strong']).toBe('#111111')
    expect(colors['markup-emphasis']).toBe('#222222')
    expect(colors['markup-code']).toBe('#333333')
  })
})

describe('the name', () => {
  const nameOf = (name: unknown, fallback = 'file') =>
    themeOf({ name, type: 'dark' }, fallback).name

  it('is the one in the file, or else that of the file', () => {
    expect(nameOf('Monokai')).toBe('Monokai')
    expect(nameOf(undefined)).toBe('file')
    expect(nameOf('  \n')).toBe('file')
    expect(nameOf(undefined, '\u0000')).toBe('Theme')
  })

  it('is one short line, whatever is in it', () => {
    expect(nameOf('a\u0000b\nc\u202ed\u200b')).toBe('abcd')
    expect(nameOf('🌹'.repeat(10_000))).toBe('🌹'.repeat(64))
    expect(nameOf('<img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>')
  })
})

describe('refusing', () => {
  const COMMAND = 'Developer: Generate Color Theme From Current Settings'

  it('tells how to get a complete file of one that builds on another', () => {
    const theme = { include: './dark_vs.json', colors: BASE }
    expect(() => themeOf(theme)).toThrow('builds on another file')
    expect(() => themeOf(theme)).toThrow(COMMAND)
  })

  it('tells the same of a file that leaves even its background open', () => {
    expect(() => themeOf({ colors: { foreground: '#fff' } })).toThrow('background')
    expect(() => themeOf({ colors: { foreground: '#fff' } })).toThrow(COMMAND)
  })

  it('says what is no theme', () => {
    expect(() => themeFromVsCode('{', 'x')).toThrow('not a VS Code color theme')
  })
})

it('lets no text of a file through but its name', () => {
  const evil = [
    '#fff;}body{display:none',
    '#fff</style><script>alert(1)</script>',
    'url(https://evil.example/x)',
    'var(--x)',
    '#fff\n',
  ]
  for (const bad of evil) {
    const colors = Object.fromEntries(
      ['sideBar.background', 'editor.selectionBackground', 'focusBorder'].map((key) => [key, bad]),
    )
    const theme = colorsOf(colors, [rule('comment', bad), rule(bad, '#fff')])
    for (const color of Object.values(theme))
      expect(color).toMatch(/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/)
  }
})
