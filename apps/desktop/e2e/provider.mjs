/**
 * A fake OpenID Connect provider, for `run.mjs`, in a container next to the server. It believes
 * everything: a code, and then the access token, is the base64url of what it says about the person.
 */
import { createServer } from 'node:http'

const origin = `http://${process.env.HOSTNAME_OF_PROVIDER}:9000`
const endpoints = JSON.stringify({
  authorization_endpoint: `${origin}/authorize`,
  token_endpoint: `${origin}/token`,
  userinfo_endpoint: `${origin}/userinfo`,
})
/** The server asks for these until it gets them, so at first a few things go wrong. */
const discovery = [
  [500, '{}'],
  [200, 'Welcome!'],
  [200, '{}'],
]

async function answer(request) {
  if (request.url === '/.well-known/openid-configuration')
    return discovery.shift() ?? [200, endpoints]
  if (request.url === '/token') {
    let form = ''
    for await (const chunk of request) form += chunk
    const code = new URLSearchParams(form).get('code')
    return [
      200,
      JSON.stringify(
        code === 'refused' ? { error_description: 'Not you.' } : { access_token: code },
      ),
    ]
  }
  const token = request.headers.authorization?.replace('Bearer ', '') ?? ''
  return [200, Buffer.from(token, 'base64url').toString()]
}

createServer((request, response) => {
  void answer(request).then(([status, body]) => {
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(body)
  })
}).listen(9000)
