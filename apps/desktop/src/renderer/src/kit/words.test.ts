import { describe, expect, it } from 'vitest'
import { countWords } from './words'

describe('countWords', () => {
  it.each([
    ['', 0],
    ['  \n\t ', 0],
    ['one', 1],
    ['# Hello, **world**!', 2],
    ["don't stop", 2],
    ['a 42 b', 3],
    ['olá você', 2],
    ['- [ ] --- ***', 0],
  ])('counts %j as %i', (text, words) => {
    expect(countWords(text)).toBe(words)
  })

  it('counts words in scripts without spaces', () => {
    expect(countWords('今日は良い天気です')).toBeGreaterThan(1)
  })
})
