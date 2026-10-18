import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { loopback, pkce } from './oauth'

describe('pkce', () => {
  it('makes an S256 challenge of a fresh verifier', () => {
    const { verifier, challenge } = pkce()
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'))
    expect(pkce().verifier).not.toBe(verifier)
  })
})

describe('loopback', () => {
  it('takes the code the browser brings back, and stops listening', async () => {
    const { port, code } = await loopback()
    expect((await fetch(`http://127.0.0.1:${port}/favicon.ico`)).status).toBe(404)
    const page = await fetch(`http://127.0.0.1:${port}/?code=abc`)
    expect(await page.text()).toContain('Signed in')
    expect(await code).toBe('abc')
    await expect(fetch(`http://127.0.0.1:${port}/?code=again`)).rejects.toThrow()
  })

  it('reports the error the server passed on', async () => {
    const { port, code } = await loopback()
    void fetch(`http://127.0.0.1:${port}/?error=access_denied`)
    await expect(code).rejects.toThrow('access_denied')
  })

  it('gives up after a while', async () => {
    const { code } = await loopback(20)
    await expect(code).rejects.toThrow(/Timed out/)
  })
})
