import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/** A PKCE pair: the verifier stays here until the exchange; the server only sees its S256. */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

const PAGE = (message: string) =>
  `<!doctype html><meta charset="utf-8"><title>co-write</title>` +
  `<body style="font:16px system-ui;padding:3em;background:#1d0f14;color:#f3e3e8">${message}</body>`

/**
 * Listens on 127.0.0.1 (a free port) for the one request the server's redirect sends the
 * browser: `/?code=…` or `/?error=…`. Settles on that request, or after `timeoutMs`, and stops.
 */
export async function loopback(timeoutMs = 5 * 60_000): Promise<{
  port: number
  code: Promise<string>
}> {
  let settle!: (result: { code: string } | { error: string }) => void
  const result = new Promise<{ code: string } | { error: string }>((resolve) => (settle = resolve))
  const server = createServer((request, response) => {
    const params = new URL(request.url ?? '/', 'http://127.0.0.1').searchParams
    const code = params.get('code')
    const error = params.get('error')
    if (!code && !error) {
      response.writeHead(404).end()
      return
    }
    const ok = Boolean(code)
    response
      .writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' })
      .end(
        PAGE(
          ok
            ? 'Signed in. You can close this tab and go back to co-write.'
            : 'Sign-in failed. Go back to co-write and try again.',
        ),
      )
    settle(code ? { code } : { error: error! })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const timer = setTimeout(() => settle({ error: 'Timed out waiting for the browser.' }), timeoutMs)
  const code = result.then((outcome) => {
    clearTimeout(timer)
    server.close()
    if ('error' in outcome) throw new Error(`Sign-in failed: ${outcome.error}`)
    return outcome.code
  })
  return { port: (server.address() as AddressInfo).port, code }
}
