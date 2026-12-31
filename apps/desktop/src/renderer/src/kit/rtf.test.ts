import { toHtml } from 'hast-util-to-html'
import { describe, expect, it } from 'vitest'
import { exportPage } from './export-page'
import { textOf } from './hast'
import { renderRtf } from './rtf'

const NBSP = '\u00a0'.repeat(4)

const html = (rtf: string) => toHtml(renderRtf(rtf))

describe('renderRtf', () => {
  it('renders paragraphs and the usual character formatting', () => {
    expect(html('{\\rtf1\\ansi Hello \\b bold\\b0  and \\i italic\\i0 .\\par Second}')).toBe(
      '<p>Hello <strong>bold</strong> and <em>italic</em>.</p><p>Second</p>',
    )
    expect(html('{\\rtf1 \\ul under\\ulnone  \\strike gone\\strike0 \\par}')).toBe(
      '<p><u>under</u> <s>gone</s></p>',
    )
  })

  it('scopes formatting to its group', () => {
    expect(html('{\\rtf1 a {\\b b} c\\par}')).toBe('<p>a <strong>b</strong> c</p>')
  })

  it('keeps blank lines, line breaks and alignment', () => {
    expect(html('{\\rtf1 a\\par\\par b\\line c\\par}')).toBe('<p>a</p><p><br></p><p>b<br>c</p>')
    expect(html('{\\rtf1 \\pard\\qc centered\\par\\pard plain\\par}')).toBe(
      '<p style="text-align:center">centered</p><p>plain</p>',
    )
  })

  it('decodes escapes: hex bytes, unicode with its fallback, symbols', () => {
    // \u-10179\u-8704 is the surrogate pair of U+1F600; the `?` after each is the fallback.
    const rtf =
      "{\\rtf1\\ansi\\ansicpg1252 caf\\'e9 \\u8364? \\u-10179?\\u-8704? \\emdash  \\{x\\}\\par}"
    expect(html(rtf)).toBe('<p>café € \u{1F600} \u2014 {x}</p>')
  })

  it('skips font tables, colours, pictures, headers and ignorable destinations', () => {
    const rtf =
      '{\\rtf1{\\fonttbl{\\f0 Arial;}}{\\colortbl;\\red255;}{\\*\\generator Word}{\\info{\\title t}}' +
      '{\\pict\\wmetafile8 0123abcd}{\\header hidden}Visible\\par}'
    expect(html(rtf)).toBe('<p>Visible</p>')
  })

  it('shows the result of a field, not its instruction', () => {
    expect(
      html('{\\rtf1 See {\\field{\\*\\fldinst{HYPERLINK "http://x"}}{\\fldrslt the site}}\\par}'),
    ).toBe('<p>See the site</p>')
  })

  it('ignores raw line breaks and survives garbage', () => {
    expect(html('{\\rtf1 one\r\ntwo\\par}')).toBe('<p>onetwo</p>')
    expect(renderRtf('').children).toEqual([])
    expect(() => renderRtf("{\\rtf1 {{{ \\b \\u \\' \\bin5 ab}")).not.toThrow()
  })

  it('never emits anything but text, formatting and breaks', () => {
    const out = html('{\\rtf1 <script>alert(1)</script> <b onclick=x>y</b>\\par}')
    expect(out).toBe('<p>&#x3C;script>alert(1)&#x3C;/script> &#x3C;b onclick=x>y&#x3C;/b></p>')
  })
})

describe('what is easily got wrong', () => {
  it('knows only its own control words', () => {
    expect(html('{\\rtf1 a\\constructor b\\toString c\\valueOf d\\__proto__ e\\par}')).toBe(
      '<p>abcd\u2011_proto__ e</p>',
    )
  })

  it('drops the fallback of a character only up to the end of its group', () => {
    expect(html('{\\rtf1 {\\u8364}5 {\\u8364 {x}y}\\par}')).toBe('<p>€5 €xy</p>')
    expect(html("{\\rtf1 \\uc2\\u8364 EU5 \\uc0\\u8364 5 \\uc1\\u8364\\'805\\par}")).toBe(
      '<p>€5 €5 €5</p>',
    )
  })

  it('does not show what a skipped group holds, whatever that is', () => {
    expect(html('{\\rtf1 a{\\*\\x \\par b\\line\\tab\\u65?{c}\\par}d\\par}')).toBe('<p>ad</p>')
  })

  it('takes over alignment until the paragraph settings are reset', () => {
    expect(html('{\\rtf1 \\qr a\\par b\\par\\pard c\\par}')).toBe(
      '<p style="text-align:right">a</p><p style="text-align:right">b</p><p>c</p>',
    )
  })

  it('reads the letters of other alphabets', () => {
    expect(html("{\\rtf1\\ansicpg1251 \\'cc\\'e8\\'f0\\par}")).toBe('<p>Мир</p>')
    expect(html("{\\rtf1\\ansicpg99999 caf\\'e9\\par}")).toBe('<p>café</p>')
  })

  it('covers the lines of its source, for both columns to scroll together', () => {
    expect(renderRtf('{\\rtf1\n a\\par\n}').position?.end.line).toBe(3)
    expect(renderRtf('').position?.end.line).toBe(1)
  })

  it('spaces out tabs and the cells of a table', () => {
    expect(textOf(renderRtf('{\\rtf1 a\\tab b\\cell c\\row}'))).toBe(`a${NBSP}b${NBSP}c`)
  })

  it('makes pages that can be exported', () => {
    const none = { css: '', image: () => null, diagram: () => null }
    const page = exportPage(renderRtf('{\\rtf1 \\qc a \\b b\\par}'), { title: 'x', ...none })
    expect(page).toContain('<p style="text-align:center">a <strong>b</strong></p>')
  })

  it('is quick with a large picture', () => {
    const start = performance.now()
    renderRtf(`{\\rtf1{\\pict ${'0123456789abcdef'.repeat(125_000)}}a\\par}`)
    // CI measures coverage meanwhile, which makes this about 18 times slower.
    expect(performance.now() - start).toBeLessThan(import.meta.env['CI'] ? 10_000 : 1000)
  })
})
