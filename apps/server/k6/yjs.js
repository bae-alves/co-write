/**
 * Just enough of Yjs and y-protocols for a k6 user to be an editor: every VU has its own
 * JavaScript runtime, and the real Yjs in hundreds of them is too much. The server can't tell the
 * difference, and neither can Yjs (yjs.test.mjs).
 *
 * What makes it this small: each client only appends to its own run in the text `content`.
 * So a document is a map of client id → what that client typed, and a clock is a length.
 */
const TEXT = 'content'
const CONTENT_STRING = 4
const HAS_ORIGIN = 0x80
const HAS_RIGHT_ORIGIN = 0x40

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const MESSAGE_SYNC = 0
const MESSAGE_AWARENESS = 1

export const SYNC_STEP1 = 0
export const SYNC_STEP2 = 1
export const SYNC_UPDATE = 2

/** lib0 `writeVarUint`. No shifts: client ids have 32 bits. */
function writeUint(out, value) {
  while (value > 0x7f) {
    out.push((value % 128) | 0x80)
    value = Math.floor(value / 128)
  }
  out.push(value)
}

function writeBytes(out, bytes) {
  writeUint(out, bytes.length)
  for (const byte of bytes) out.push(byte)
}

const writeString = (out, text) => writeBytes(out, encoder.encode(text))

class Reader {
  constructor(bytes) {
    this.bytes = bytes
    this.at = 0
  }
  byte() {
    if (this.at >= this.bytes.length) throw new Error('Unexpected end of a message')
    return this.bytes[this.at++]
  }
  uint() {
    let value = 0
    let factor = 1
    for (;;) {
      const byte = this.byte()
      value += (byte & 0x7f) * factor
      if (byte < 0x80) return value
      factor *= 128
    }
  }
  take() {
    const length = this.uint()
    this.at += length
    return this.bytes.subarray(this.at - length, this.at)
  }
  string() {
    return decoder.decode(this.take())
  }
}

function writeRun(out, client, clock, text) {
  writeUint(out, 1) // structs of this client
  writeUint(out, client)
  writeUint(out, clock)
  if (clock > 0) {
    out.push(CONTENT_STRING | HAS_ORIGIN)
    writeUint(out, client)
    writeUint(out, clock - 1)
  } else {
    out.push(CONTENT_STRING)
    writeUint(out, 1) // the parent is a root type, by name
    writeString(out, TEXT)
  }
  writeString(out, text)
}

function encodeRuns(runs) {
  const out = []
  writeUint(out, runs.length)
  for (const [client, clock, text] of runs) writeRun(out, client, clock, text)
  writeUint(out, 0) // nothing deleted
  return new Uint8Array(out)
}

/** The update for `text` typed by `client`, who has typed `clock` characters before. */
export const append = (client, clock, text) => encodeRuns([[client, clock, text]])

/** The whole document as one update. Yjs puts the highest client id first. */
export const encodeState = (state) =>
  encodeRuns([...state].sort(([a], [b]) => b - a).map(([client, text]) => [client, 0, text]))

export function decodeUpdate(update) {
  const reader = new Reader(update)
  const runs = []
  for (let clients = reader.uint(); clients > 0; clients--) {
    let structs = reader.uint()
    const client = reader.uint()
    let clock = reader.uint()
    for (; structs > 0; structs--) {
      const info = reader.byte()
      if ((info & 0x1f) !== CONTENT_STRING || info & HAS_RIGHT_ORIGIN) {
        throw new Error('An update that this harness did not write')
      }
      if (info & HAS_ORIGIN) {
        reader.uint()
        reader.uint()
      } else {
        reader.uint()
        reader.take()
      }
      const text = reader.string()
      runs.push({ client, clock, text })
      clock += text.length
    }
  }
  return runs
}

/** Adds an update to a document. False if something that came before it is missing. */
export function merge(state, update) {
  let complete = true
  for (const { client, clock, text } of decodeUpdate(update)) {
    const known = state.get(client) ?? ''
    if (clock > known.length) complete = false
    else if (clock + text.length > known.length) {
      state.set(client, known + text.slice(known.length - clock))
    }
  }
  return complete
}

export function encodeSync(step, payload) {
  const out = [MESSAGE_SYNC, step]
  writeBytes(out, payload)
  return new Uint8Array(out)
}

/** The presence of one client; `state` null says that it left. */
export function encodeAwareness(client, clock, state) {
  const entry = []
  writeUint(entry, 1)
  writeUint(entry, client)
  writeUint(entry, clock)
  writeString(entry, JSON.stringify(state))
  const out = [MESSAGE_AWARENESS]
  writeBytes(out, entry)
  return new Uint8Array(out)
}

export function decodeFrame(bytes) {
  const reader = new Reader(bytes)
  const type = reader.uint()
  if (type === MESSAGE_SYNC) return { type: 'sync', step: reader.uint(), payload: reader.take() }
  if (type !== MESSAGE_AWARENESS) return { type: 'other' }
  const payload = reader.take()
  const inner = new Reader(payload)
  const entries = []
  for (let count = inner.uint(); count > 0; count--) {
    entries.push({ client: inner.uint(), clock: inner.uint(), state: JSON.parse(inner.string()) })
  }
  return { type: 'awareness', payload, entries }
}
