// Regenerates key-fixtures.json: Ed25519 keys and login signatures made by node:crypto, exactly
// as the desktop's main process makes them, so the server's verification is tested against them.
//
//   node apps/server/src/test/resources/generate-key-fixtures.mjs
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { writeFileSync } from 'node:fs'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const der = publicKey.export({ format: 'der', type: 'spki' })
const origin = 'https://write.example.org'
const nonce = 'fixture-nonce-0123456789'
const message = `co-write-login\n${origin}\n${nonce}`
const fixture = {
  publicKey: publicKey.export({ format: 'pem', type: 'spki' }),
  fingerprint: `SHA256:${createHash('sha256').update(der).digest('base64').replace(/=+$/, '')}`,
  origin,
  nonce,
  signature: sign(null, Buffer.from(message), privateKey).toString('base64'),
  // Not Ed25519: must be refused.
  rsaPublicKey: generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({
    format: 'pem',
    type: 'spki',
  }),
}
writeFileSync(
  new URL('./key-fixtures.json', import.meta.url),
  `${JSON.stringify(fixture, null, 2)}\n`,
)
