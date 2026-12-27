import { describe, expect, it } from 'vitest'
import { encodeLink, relativePath, remoteHost, resolveLink, resolvePath } from './links'

describe('remoteHost', () => {
  it.each([
    ['https://img.example/a.png?x=1', 'img.example'],
    ['HTTP://img.example:8080/a.png', 'img.example:8080'],
    ['https://user:secret@img.example/a.png', 'img.example'],
  ])('names the host of %s', (src, host) => {
    expect(remoteHost(src)).toBe(host)
  })

  it.each([
    'a.png',
    '../img/a.png',
    '/a.png',
    'data:image/png;base64,AA',
    'app://co-write/a.png',
    '',
    'https://',
  ])('is null for %j', (src) => {
    expect(remoteHost(src)).toBeNull()
  })
})

describe('relativePath', () => {
  it.each([
    ['a.md', 'b.md', 'b.md'],
    ['docs/a.md', 'docs/b.md', 'b.md'],
    ['docs/a.md', 'docs/img/b.png', 'img/b.png'],
    ['docs/a.md', 'b.md', '../b.md'],
    ['docs/deep/a.md', 'img/b.png', '../../img/b.png'],
    ['docs/a.md', 'docs2/b.md', '../docs2/b.md'],
    ['a/x/a.md', 'b/x/b.md', '../../b/x/b.md'],
  ])('from %s to %s is %s, and leads there', (from, path, expected) => {
    expect(relativePath(path, from)).toBe(expected)
    expect(resolvePath(expected, from)).toBe(path)
  })
})

describe('encodeLink', () => {
  it.each([
    'my notes (old).md',
    'c#.md',
    '100%.md',
    'why?.md',
    'a<b>\\c.md',
    'Olá/日本.md',
    'a%20b.md',
  ])('leads to %s again', (path) => {
    const encoded = encodeLink(path)
    expect(encoded).not.toMatch(/[\s()<>#?\\]/)
    expect(resolveLink(encoded, 'x.md')).toEqual({ kind: 'file', path, id: null })
  })

  it('leaves the letters of every alphabet alone', () => {
    expect(encodeLink('Olá/日本.md')).toBe('Olá/日本.md')
  })
})

describe('resolveLink', () => {
  it.each([
    ['#intro', { kind: 'anchor', id: 'intro' }],
    ['#Ol%C3%A1-Voc%C3%AA', { kind: 'anchor', id: 'olá-você' }],
    ['#fn-1', { kind: 'anchor', id: 'fn-1' }],
  ])('finds the anchor in %s', (href, target) => {
    expect(resolveLink(href, 'docs/a.md')).toEqual(target)
    expect(resolveLink(href, null)).toEqual(target)
  })

  it.each(['https://example.org/x?y#z', 'http://example.org', 'mailto:ana@example.org'])(
    'passes %s on as it is',
    (url) => {
      expect(resolveLink(url, 'a.md')).toEqual({ kind: 'external', url })
      expect(resolveLink(url, null)).toEqual({ kind: 'external', url })
    },
  )

  it.each([
    ['b.md', 'docs/b.md', null],
    ['./b.md', 'docs/b.md', null],
    ['sub/c.md', 'docs/sub/c.md', null],
    ['../readme.md', 'readme.md', null],
    ['/readme.md', 'readme.md', null],
    ['b.md#Setup', 'docs/b.md', 'setup'],
    ['b.md?raw=1#x', 'docs/b.md', 'x'],
    ['my%20notes.md', 'docs/my notes.md', null],
    ['sub//c.md', 'docs/sub/c.md', null],
    ['b.md#', 'docs/b.md', null],
  ])('resolves %s against the open file', (href, path, id) => {
    expect(resolveLink(href, 'docs/a.md')).toEqual({ kind: 'file', path, id })
  })

  it.each([
    ['past the root', '../../etc/passwd'],
    ['past the root from an absolute path', '/../x.md'],
    ['past the root, encoded', '..%2F..%2Fx.md'],
    ['another scheme', 'file:///etc/passwd'],
    ['a script', 'javascript:alert(1)'],
    ['a script in disguise', 'JaVaScRiPt:alert(1)'],
    ['a protocol-relative address', '//evil.example/x.md'],
    ['broken encoding', '%E0%A4%A.md'],
    ['a NUL', 'a%00.md'],
    ['nothing', ''],
    ['an empty anchor', '#'],
    ['a folder', 'sub/'],
  ])('refuses %s', (_name, href) => {
    expect(resolveLink(href, 'docs/a.md')).toBeNull()
  })

  it('has no files to resolve against in a shared document', () => {
    expect(resolveLink('b.md', null)).toBeNull()
  })
})
