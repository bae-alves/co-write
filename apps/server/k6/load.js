/**
 * People who write together, as the server sees them. Everyone opens a document they share with
 * three others, types for a while, leaves, and comes back. run.mjs runs this against an instance of
 * its own.
 */
import { b64encode } from 'k6/encoding'
import exec from 'k6/execution'
import http from 'k6/http'
import { Counter, Rate, Trend } from 'k6/metrics'
import { sleep } from 'k6'
import { WebSocket } from 'k6/websockets'
import {
  append,
  decodeFrame,
  encodeAwareness,
  encodeState,
  encodeSync,
  merge,
  SYNC_STEP1,
  SYNC_STEP2,
  SYNC_UPDATE,
} from './yjs.js'

const TARGET = __ENV.TARGET
const PER_DOCUMENT = 4
/** Someone who doesn't stop to think. One of these is worth several real people. */
const KEYSTROKE_MS = 300
/** How long the server may take to confirm the last edit before the session counts as broken. */
const PATIENCE_MS = 10_000
/** How long people take to finish when they have to go: a session, and the pause after it. */
const LAST_SESSION_S = 45

/** `stages` are seconds and how many people there are at the end of them. */
const PROFILES = {
  // Does it work at all? Runs in CI.
  smoke: {
    stages: [
      [5, 8],
      [55, 8],
    ],
  },
  // The most people it should serve well.
  load: {
    stages: [
      [60, 100],
      [300, 100],
    ],
  },
  // Everyone at once, and then: is it as good as before?
  spike: {
    stages: [
      [10, 20],
      [60, 20],
      [10, 300],
      [60, 300],
      [5, 20],
      [LAST_SESSION_S + 60, 20],
    ],
    // From which second on. A crowd is gone when the last of them is done.
    phases: { before: 0, crowd: 70, after: 145 + LAST_SESSION_S },
  },
  // An ordinary day, for long enough to see what piles up.
  soak: {
    stages: [
      [60, 40],
      [60 * (Number(__ENV.MINUTES) || 60), 40],
    ],
  },
}
const profile = PROFILES[__ENV.PROFILE]
if (!profile) throw new Error(`PROFILE is one of ${Object.keys(PROFILES).join(', ')}`)

/** From a keystroke until it is stored and on the screen of someone in the document. */
const editLatency = new Trend('edit_latency', true)
/** From opening a document until all of it is there. */
const openLatency = new Trend('open_latency', true)
/** Sessions that the server ended, or where it stopped answering. */
const broken = new Rate('broken_sessions')
/** Edits that the server had confirmed, and that are missing later. */
const lost = new Counter('lost_edits')

const phases = profile.phases ?? { all: 0 }
const phase = () => {
  const seconds = (Date.now() - exec.scenario.startTime) / 1000
  return Object.keys(phases).findLast((name) => seconds >= phases[name])
}

const thresholds = {
  lost_edits: ['count==0'],
  broken_sessions: ['rate<0.01'],
  http_req_failed: ['rate<0.01'],
}
// CI runs the smoke test, on machines that are as fast as their neighbours let them be.
const timed = __ENV.PROFILE === 'smoke' ? [] : Object.keys(phases)
for (const name of timed) {
  // A crowd may have to wait, but not for long, and nobody is turned away.
  const crowd = name === 'crowd'
  thresholds[`edit_latency{phase:${name}}`] = [crowd ? 'p(95)<2000' : 'p(95)<200']
  thresholds[`open_latency{phase:${name}}`] = [crowd ? 'p(95)<5000' : 'p(95)<500']
}

export const options = {
  scenarios: {
    people: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: profile.stages.map(([seconds, target]) => ({ duration: `${seconds}s`, target })),
      gracefulRampDown: `${LAST_SESSION_S}s`,
      gracefulStop: `${LAST_SESSION_S}s`,
    },
  },
  thresholds,
  setupTimeout: '3m',
  // Without `url`: there is a ticket in it, so every session would be a time series of its own.
  systemTags: ['name', 'method', 'status', 'error_code', 'expected_response'],
}

function call(method, path, { token, body, name = path } = {}) {
  return http.request(method, TARGET + path, body && JSON.stringify(body), {
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    tags: { name },
  })
}

function must(response) {
  if (response.status >= 200 && response.status < 300) return response
  throw new Error(`${response.request.url}: ${response.status} ${response.body}`)
}

/** Registers someone the way the desktop does: a new key signs the server's nonce. */
async function register(username) {
  const { publicKey, privateKey } = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']) // prettier-ignore
  const spki = b64encode(await crypto.subtle.exportKey('spki', publicKey))
  const { nonce } = must(call('POST', '/api/auth/challenge')).json()
  const message = new TextEncoder().encode(`co-write-login\n${TARGET}\n${nonce}`)
  const body = {
    username,
    publicKey: `-----BEGIN PUBLIC KEY-----\n${spki}\n-----END PUBLIC KEY-----\n`,
    nonce,
    origin: TARGET,
    signature: b64encode(await crypto.subtle.sign('Ed25519', privateKey, message)),
  }
  return { username, token: must(call('POST', '/api/auth/register', { body })).json('token') }
}

export async function setup() {
  const crowd = Math.max(...profile.stages.map(([, target]) => target))
  const run = Date.now().toString(36)
  const people = []
  let owner
  let documentId
  for (let i = 0; i < crowd; i++) {
    const { username, token } = await register(`k6-${run}-${i}`)
    if (i % PER_DOCUMENT === 0) {
      owner = token
      documentId = must(call('POST', '/api/docs', { token, body: { title: `k6 ${i}` } })).json('id')
    } else {
      const body = { username, role: 'editor' }
      must(call('PUT', `/api/docs/${documentId}/members`, { token: owner, body }))
    }
    people.push({ token, documentId })
  }
  return people
}

// What this user's app remembers from one session to the next.
const text = new Map()
let presence = 0
let confirmed = 0

export default async function (people) {
  const client = exec.vu.idInTest
  const { token, documentId } = people[(client - 1) % people.length]

  const started = Date.now()
  call('GET', '/api/docs', { token })
  const response = call('POST', '/api/ws-ticket', { token, body: { documentId } })
  const ended = response.status === 200 ? await write(client, documentId, response.json('ticket'), started) : 'no ticket' // prettier-ignore
  broken.add(ended !== 'left', { ended })
  sleep(1 + Math.random() * 4)
}

/** One session in a document. Resolves with how it ended; `left` is how it should. */
function write(client, documentId, ticket, started) {
  return new Promise((resolve) => {
    const ws = new WebSocket(
      `${TARGET.replace(/^http/, 'ws')}/ws/docs/${documentId}?ticket=${ticket}`,
      null,
      { tags: { name: '/ws/docs/{id}' } },
    )
    ws.binaryType = 'arraybuffer'
    const send = (frame) => ws.send(frame.buffer)
    const typed = () => text.get(client) ?? ''

    let ended = 'dropped'
    let synced = false
    let leaving = false
    /** What the server sends of the document until it says that this was all. */
    const stored = new Map()
    const timers = []

    const type = () => {
      const letter = Math.random() < 0.2 ? ' ' : 'e'
      send(encodeSync(SYNC_UPDATE, append(client, typed().length, letter)))
      text.set(client, typed() + letter)
      // The cursor moves with every letter. The server sends presence to everyone, the sender too,
      // and only after what came before it is stored: that makes it a confirmation.
      const state = { user: { name: `k6-${client}` }, cursor: typed().length, at: Date.now() }
      send(encodeAwareness(client, ++presence, state))
    }

    const start = () => {
      synced = true
      openLatency.add(Date.now() - started, { phase: phase() })
      if ((stored.get(client) ?? '').length < confirmed) lost.add(1)
      for (const [other, theirs] of stored) {
        if (theirs.length > (text.get(other) ?? '').length) text.set(other, theirs)
      }
      const typing = setInterval(type, KEYSTROKE_MS)
      timers.push(typing)
      const leave = () => {
        clearInterval(typing)
        leaving = true
        timers.push(setTimeout(() => finish('unanswered'), PATIENCE_MS))
        leaveIfConfirmed()
      }
      timers.push(setTimeout(leave, 15_000 + Math.random() * 15_000))
    }

    const finish = (how) => {
      ended = how
      ws.close()
    }
    const leaveIfConfirmed = () => {
      if (leaving && confirmed === typed().length) finish('left')
    }

    ws.onopen = () => {
      send(encodeSync(SYNC_STEP1, new Uint8Array([0])))
      timers.push(setTimeout(() => synced || finish('never synced'), PATIENCE_MS))
    }
    ws.onmessage = ({ data }) => {
      const frame = decodeFrame(new Uint8Array(data))
      if (frame.type === 'awareness') {
        // Before that, it is what others did a while ago.
        if (!synced) return
        for (const { client: who, state } of frame.entries) {
          if (state) editLatency.add(Date.now() - state.at, { phase: phase() })
          if (state && who === client) confirmed = state.cursor
        }
        leaveIfConfirmed()
      } else if (frame.step === SYNC_STEP1) {
        // The server wants a snapshot, to replace the updates it has.
        send(encodeSync(SYNC_STEP2, encodeState(text)))
      } else if (frame.step === SYNC_STEP2) {
        if (!synced) start()
      } else if (!merge(synced ? text : stored, frame.payload) && synced) {
        lost.add(1)
      }
    }
    ws.onclose = () => {
      timers.forEach(clearTimeout)
      resolve(ended)
    }
  })
}
