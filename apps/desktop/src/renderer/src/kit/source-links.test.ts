import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { linkAt } from './source-links'

/** The link at the `|` in `text`. */
function at(text: string) {
  const pos = text.indexOf('|')
  const doc = text.replace('|', '')
  const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) })
  ensureSyntaxTree(state, doc.length, 5000)
  return linkAt(state, pos)
}

describe('linkAt', () => {
  it.each([
    ['the text of a link', 'see [the d|ocs](docs/a.md) now', 'docs/a.md'],
    ['its address', 'see [docs](docs/|a.md) now', 'docs/a.md'],
    ['formatted link text', '[**bo|ld**](a.md)', 'a.md'],
    ['a link with a title', '[a|](b.md "Title")', 'b.md'],
    ['an address in angle brackets', '[a|](<my notes.md>)', 'my notes.md'],
    ['an autolink', '<https://exam|ple.org>', 'https://example.org'],
    ['a bare address', 'go to https://exam|ple.org/x now', 'https://example.org/x'],
    ['a bare www address', 'go to www.exam|ple.org now', 'http://www.example.org'],
    ['a bare mail address', 'ask ana@exam|ple.org now', 'mailto:ana@example.org'],
    ['an image', '![a|lt](img.png)', 'img.png'],
    ['a full reference', '[te|xt][Ref]\n\n[ref]: a.md', 'a.md'],
    ['a collapsed reference', '[re|f][]\n\n[ref]: a.md', 'a.md'],
    ['a shortcut reference', '[re|f]\n\n[ref]: a.md', 'a.md'],
    ['a definition', '[ref]: docs/|a.md', 'docs/a.md'],
  ])('finds %s', (_name, text, href) => {
    expect(at(text)).toBe(href)
  })

  it.each([
    ['plain text', 'just te|xt'],
    ['next to a link', 'an|y [a](b.md)'],
    ['a reference without a definition', '[te|xt][nowhere]'],
    ['code', '`[a|](b.md)`'],
    ['a task box', '- [x|] done'],
  ])('finds nothing in %s', (_name, text) => {
    expect(at(text)).toBeNull()
  })
})
