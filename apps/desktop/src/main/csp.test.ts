import { describe, expect, it } from 'vitest'
import { buildCsp } from './csp'

const directive = (csp: string, name: string) =>
  csp.split('; ').find((part) => part.startsWith(name + ' '))
const base = { dev: false, serverOrigin: null, remoteImages: false }

describe('buildCsp', () => {
  it('loads nothing from elsewhere by default', () => {
    expect(buildCsp(base)).not.toMatch(/https?:|wss?:|\*/)
    expect(directive(buildCsp(base), 'img-src')).toBe("img-src 'self' data: blob:")
  })

  it('lets images, and only images, come from https addresses when the user wants them', () => {
    const csp = buildCsp({ ...base, remoteImages: true })
    expect(directive(csp, 'img-src')).toBe("img-src 'self' data: blob: https:")
    expect(csp.replace(/img-src [^;]*/, '')).not.toContain('https:')
  })

  it('connects to the chosen server only', () => {
    const csp = buildCsp({ ...base, serverOrigin: 'https://co.example' })
    expect(directive(csp, 'connect-src')).toBe(
      "connect-src 'self' https://co.example wss://co.example",
    )
    expect(directive(csp, 'img-src')).not.toContain('co.example')
  })

  it('never allows inline scripts in the packaged app', () => {
    expect(directive(buildCsp({ ...base, remoteImages: true }), 'script-src')).toBe(
      "script-src 'self'",
    )
  })
})
