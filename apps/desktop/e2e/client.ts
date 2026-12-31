/** What the end-to-end tests have in common: people, requests and sockets of a running server. */
import { execFile } from 'node:child_process'
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import { promisify } from 'node:util'
import { ticketSocket } from '@/features/document/repository'
import { ApiError } from '@/server/repository'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'
import { afterEach, expect, it } from 'vitest'
import classes from './classes.json'

export const SERVER = process.env['CO_WRITE_E2E_SERVER'] ?? ''
/** Of Docker Compose. Only `run.mjs` sets it: these tests need the instance that it starts. */
export const PROJECT = process.env['CO_WRITE_E2E_PROJECT'] ?? ''
const LEDGER = process.env['CO_WRITE_E2E_LEDGER']
export const WS = `${SERVER.replace(/^http/, 'ws')}/ws/docs`

/** Tests of one route: `given(input, class, test)` is for one class of `classes.json`. */
export function route(name: keyof typeof classes) {
  const inputs: Record<string, string[]> = classes[name]
  return (input: string, kind: string, test: () => Promise<void>) => {
    if (!inputs[input]?.includes(kind))
      throw new Error(`classes.json: ${name} | ${input} | ${kind}?`)
    it(`${input}: ${kind}`, async () => {
      await test()
      if (LEDGER) appendFileSync(LEDGER, `${name} | ${input} | ${kind}\n`)
    })
  }
}

export interface Answer {
  readonly status: number
  readonly body: unknown
  readonly headers: Headers
}

export async function call(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<Answer> {
  const { token, body, headers } = options
  const response = await fetch(`${SERVER}${path}`, {
    method,
    redirect: 'manual',
    headers: {
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token !== undefined && { Authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body),
  })
  const text = await response.text()
  const json = response.headers.get('Content-Type')?.includes('json')
  return {
    status: response.status,
    body: json ? JSON.parse(text) : text,
    headers: response.headers,
  }
}

/** A request that has to succeed. */
export async function api<T>(path: string, body?: unknown, token?: string, method = 'POST') {
  const answer = await call(method, path, { token, body })
  if (answer.status >= 300) throw new Error(`${path}: ${answer.status} ${String(answer.body)}`)
  return answer.body as T
}

/** The classes of a body that is wrong before anyone looks at its values; `good` is a right one. */
export function wrongBodies(
  given: ReturnType<typeof route>,
  method: string,
  path: () => string | Promise<string>,
  good: Record<string, unknown>,
  token: () => Promise<string | undefined>,
) {
  const refuses = async (body: string, headers: Record<string, string> = {}) =>
    expect(await call(method, await path(), { token: await token(), body, headers })).toMatchObject(
      {
        status: 400,
        body: { error: 'Malformed request body.' },
      },
    )
  given('body', 'not JSON', () => refuses('{"'))
  given('body', 'a field too few', () =>
    refuses(JSON.stringify(Object.fromEntries(Object.entries(good).slice(1)))),
  )
  given('body', 'a field too many', () => refuses(JSON.stringify({ ...good, more: 1 })))
  given('body', 'not said to be JSON', () =>
    refuses(JSON.stringify(good), { 'Content-Type': 'text/plain' }),
  )
}

export const unique = (prefix = 'e2e') => `${prefix}-${Math.random().toString(36).slice(2, 10)}`

export interface Key {
  readonly pem: string
  readonly secret: KeyObject
}

export function newKey(): Key {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { pem: publicKey.export({ format: 'pem', type: 'spki' }) as string, secret: privateKey }
}

export interface Proof {
  readonly publicKey: string
  readonly nonce: string
  readonly origin: string
  readonly signature: string
}

export const signed = (key: Key, origin: string, nonce: string) =>
  sign(null, Buffer.from(`co-write-login\n${origin}\n${nonce}`), key.secret).toString('base64')

/** Signs a challenge of the server the way the desktop does; `other` replaces parts of the proof. */
export async function prove(
  key: Key,
  other: Partial<Proof> = {},
  headers?: Record<string, string>,
) {
  const { nonce } = (await call('POST', '/api/auth/challenge', { headers })).body as {
    nonce: string
  }
  const proof = { publicKey: key.pem, nonce, origin: new URL(SERVER).origin, ...other }
  return { signature: signed(key, proof.origin, proof.nonce), ...proof }
}

export interface Person {
  readonly name: string
  readonly token: string
  readonly key: Key
}

export async function person(name = unique(), headers?: Record<string, string>): Promise<Person> {
  const key = newKey()
  const body = { username: name, ...(await prove(key, {}, headers)) }
  const answer = await call('POST', '/api/auth/register', { body, headers })
  if (answer.status !== 200) throw new Error(`register: ${answer.status} ${String(answer.body)}`)
  return { ...(answer.body as { token: string }), name, key }
}

/** Runs SQL in the instance, for what would take too long: minutes or days have to pass. */
export async function sql(statement: string): Promise<string> {
  const psql = [
    'psql',
    '-U',
    'cowrite',
    '-d',
    'cowrite',
    '-v',
    'ON_ERROR_STOP=1',
    '-tAc',
    statement,
  ]
  const { stdout } = await promisify(execFile)('docker', ['exec', `${PROJECT}-postgres-1`, ...psql])
  return stdout.trim()
}

/** A document of `owner`; `members` is who else has which role. */
export async function document(owner: Person, members: [Person, string][] = []): Promise<string> {
  const { id } = await api<{ id: string }>('/api/docs', { title: 'E2E' }, owner.token)
  for (const [member, role] of members) {
    await api(`/api/docs/${id}/members`, { username: member.name, role }, owner.token, 'PUT')
  }
  return id
}

export const ticket = async (docId: string, token: string) =>
  (await api<{ ticket: string }>('/api/ws-ticket', { documentId: docId }, token)).ticket

const open: { destroy(): void }[] = []
afterEach(() => open.splice(0).forEach((each) => each.destroy()))

/** An editor as the desktop has it: every (re)connect trades the session for a fresh ticket. */
export function connect(docId: string, token: string, doc = new Y.Doc(), roles: string[] = []) {
  const socket = ticketSocket(async () => {
    const answer = await call('POST', '/api/ws-ticket', { token, body: { documentId: docId } })
    if (answer.status !== 200) throw new ApiError(answer.status, String(answer.body))
    const { ticket, role } = answer.body as { ticket: string; role: string }
    roles.push(role)
    return ticket
  })
  const provider = new WebsocketProvider(WS, docId, doc, {
    WebSocketPolyfill: socket as unknown as typeof WebSocket,
    disableBc: true,
  })
  open.push(provider)
  const synced = new Promise<void>((resolve) => {
    provider.on('sync', (isSynced: boolean) => isSynced && resolve())
  })
  const closed = new Promise<number>((resolve) => {
    provider.on('closed', ({ code }: { code: number }) => resolve(code))
  })
  return { doc, text: doc.getText('content'), provider, synced, closed }
}

export const until = async (condition: () => boolean | Promise<boolean>, ms = 5_000) => {
  const start = Date.now()
  while (!(await condition())) {
    if (Date.now() - start > ms) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export const SYNC = { step1: 0, step2: 1, update: 2 } as const
/** lib0's numbers: 7 bits per byte, the smallest first. */
const varUint = (value: number): number[] =>
  value > 127 ? [(value % 128) | 128, ...varUint(Math.floor(value / 128))] : [value]
export const varBytes = (bytes: Uint8Array) => [...varUint(bytes.length), ...bytes]
export const sync = (kind: number, bytes: Uint8Array) =>
  new Uint8Array([0, kind, ...varBytes(bytes)])
export const presence = (client: number, clock: number, state: unknown) =>
  new Uint8Array([
    1,
    ...varBytes(
      new Uint8Array([
        1,
        ...varUint(client),
        clock,
        ...varBytes(new TextEncoder().encode(JSON.stringify(state))),
      ]),
    ),
  ])

/** What `change` does to a document, as Yjs would send it. */
export function edit(doc: Y.Doc, change: (text: Y.Text) => void): Uint8Array {
  const before = Y.encodeStateVector(doc)
  let update = Y.encodeStateAsUpdate(doc, before)
  const listen = (bytes: Uint8Array) => (update = bytes)
  doc.on('update', listen)
  change(doc.getText('content'))
  doc.off('update', listen)
  return update
}

/** A bare socket, to say what Yjs never would. `query` is `?ticket=…`, or nothing. */
export function socket(docId: string, query: string) {
  const ws = new WebSocket(`${WS}/${docId}${query}`)
  ws.binaryType = 'arraybuffer'
  const frames: Uint8Array[] = []
  ws.onmessage = ({ data }) => frames.push(new Uint8Array(data as ArrayBuffer))
  open.push({ destroy: () => ws.close() })
  const opened = new Promise<void>((resolve) => (ws.onopen = () => resolve()))
  const closed = new Promise<number>((resolve) => (ws.onclose = ({ code }) => resolve(code)))
  const starting = (...bytes: number[]) =>
    frames.filter((frame) => bytes.every((byte, i) => frame[i] === byte))
  return {
    ws,
    frames,
    opened,
    closed,
    starting,
    send: (data: Uint8Array | string) => ws.send(data),
  }
}

/**
 * A socket that is in the room: open is not enough, the server may still be looking at the ticket.
 * It has been sent the log and has said that it has nothing; its `frames` are what comes after.
 */
export async function join(docId: string, who: Person) {
  const body = { documentId: docId }
  const { ticket, role } = await api<{ ticket: string; role: string }>(
    '/api/ws-ticket',
    body,
    who.token,
  )
  const joined = socket(docId, `?ticket=${ticket}`)
  await joined.opened
  joined.send(sync(SYNC.step1, new Uint8Array([0])))
  // Who can write is asked for their state, after everything else.
  const last = role === 'viewer' ? SYNC.step2 : SYNC.step1
  await until(() => joined.starting(0, last).length === 1)
  if (role !== 'viewer') joined.send(sync(SYNC.step2, new Uint8Array([0, 0])))
  const others = joined.frames.filter(([kind]) => kind !== 0)
  joined.frames.splice(0, joined.frames.length, ...others)
  return joined
}

/** The document's text, as somebody who opens it now gets it. */
export async function textOf(docId: string, who: Person): Promise<string> {
  const { provider, synced, text } = connect(docId, who.token)
  await synced
  const content = text.toString()
  provider.destroy()
  return content
}
