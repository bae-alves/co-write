import { beforeEach, describe, expect, it } from 'vitest'
import { createHistory } from './history'

const same = (a: string, b: string) => a === b
let history = createHistory(same)
beforeEach(() => {
  history = createHistory(same)
})

describe('history', () => {
  it('goes back to what was left, and forward again', () => {
    history.leave('a')
    history.leave('b')
    expect(history.back('c')).toBe('b')
    expect(history.back('b')).toBe('a')
    expect(history.back('a')).toBeNull()
    expect(history.forward('a')).toBe('b')
    expect(history.forward('b')).toBe('c')
    expect(history.forward('c')).toBeNull()
  })

  it('remembers where one was when going back, not where one came from', () => {
    history.leave('a')
    expect(history.back('b, further down')).toBe('a')
    expect(history.forward('a')).toBe('b, further down')
  })

  it('knows whether there is somewhere to go', () => {
    expect([history.leads('back', 'a'), history.leads('forward', null)]).toEqual([false, false])
    history.leave('a')
    expect(history.leads('back', 'a')).toBe(false) // that would be going nowhere
    expect(history.leads('back', 'b')).toBe(true)
    expect(history.leads('back', null)).toBe(true)
    history.leave('b')
    expect(history.leads('back', 'b')).toBe(true)
    expect(history.back('b')).toBe('a')
    expect([history.leads('back', 'a'), history.leads('forward', 'a')]).toEqual([false, true])
    expect(history.forward('a')).toBe('b') // asking has changed nothing
  })

  it('has nothing ahead once one goes somewhere else', () => {
    history.leave('a')
    history.back('b')
    history.leave('a')
    expect(history.forward('c')).toBeNull()
    expect(history.back('c')).toBe('a')
  })

  it('always leads to another place', () => {
    history.leave('a')
    history.leave('b')
    history.leave('b')
    expect(history.back('b')).toBe('a')
    expect(history.forward('a')).toBe('b')
    expect(history.back('b')).toBe('a')
    expect(history.back('a')).toBeNull()
  })

  it('also goes back from nowhere', () => {
    history.leave('a')
    expect(history.back(null)).toBe('a')
    expect(history.forward('a')).toBeNull()

    history.leave('a')
    history.leave('b')
    expect(history.back('c')).toBe('b')
    expect(history.back(null)).toBe('a')
    expect(history.forward('a')).toBe('c')
  })

  it('stays put at either end', () => {
    expect(history.back('a')).toBeNull()
    expect(history.forward('b')).toBeNull()
    expect(history.back('c')).toBeNull()
    history.leave('a')
    expect(history.forward('b')).toBeNull()
    expect(history.back('b')).toBe('a')
  })

  it('follows places that change, and forgets those that are gone', () => {
    for (const place of ['a', 'gone', 'b', 'c']) history.leave(place)
    history.back('d')
    history.update((place) => (place === 'gone' ? null : place.toUpperCase()))
    expect(history.back('c')).toBe('B')
    expect(history.back('B')).toBe('A')
    expect(history.back('A')).toBeNull()
    expect([history.forward('A'), history.forward('B'), history.forward('c')]).toEqual([
      'B',
      'c',
      'D',
    ])
  })

  it('keeps the last hundred', () => {
    for (let i = 0; i < 150; i++) history.leave(String(i))
    let here: string | null = 'end'
    let steps = 0
    for (let next = history.back(here); next !== null; next = history.back(here)) {
      here = next
      steps++
    }
    expect([steps, here]).toEqual([100, '50'])
  })
})
