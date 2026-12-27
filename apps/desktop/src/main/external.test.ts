import { describe, expect, it } from 'vitest'
import { isExternalUrl } from './external'

describe('isExternalUrl', () => {
  it.each(['https://example.org', 'HTTP://EXAMPLE.ORG', 'mailto:a@b.c'])('allows %s', (url) => {
    expect(isExternalUrl(url)).toBe(true)
  })
  it.each([
    '',
    'example.org',
    'file:///etc/passwd',
    'javascript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,x',
    'vscode://file/etc/passwd',
    'app://co-write/index.html',
  ])('refuses %j', (url) => {
    expect(isExternalUrl(url)).toBe(false)
  })
})
