import { describe, expect, it } from 'vitest'
import { endedAs, withPlainEndings } from './line-endings'

describe('line endings', () => {
  it.each([
    ['a\r\nb\r\n', 'a\nb\n'],
    ['a\rb', 'a\nb'],
    ['a\n\r\nb', 'a\n\nb'],
    ['a\nb', 'a\nb'],
    ['', ''],
  ])('%j reads %j in the editor', (text, plain) => {
    expect(withPlainEndings(text)).toBe(plain)
  })

  it.each([
    ['those of the file', 'a\r\nb', 'a\r\nb\r\nc'],
    ['the plain ones', 'a\nb', 'a\nb\nc'],
    ['the plain ones, without a line to go by', 'a', 'a\nb\nc'],
    ['what most lines have', 'a\r\nb\r\nc\nd', 'a\r\nb\r\nc'],
    ['the plain ones when it is a tie', 'a\r\nb\nc', 'a\nb\nc'],
    ['the plain ones instead of a lone return', 'a\rb\rc', 'a\nb\nc'],
  ])('are written as %s', (_, file, written) => {
    const lines = written.split(/\r?\n/).join('\n')
    expect(endedAs(file, lines)).toBe(written)
  })
})
