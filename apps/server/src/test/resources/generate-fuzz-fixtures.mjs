// Regenerates fuzz-fixtures.json: random editing sessions in real Yjs, with snapshots that contain
// all of the log, or only some of it. Yjs itself says whether a snapshot loses something. The
// sessions follow from the seed, so the file only changes when this script (or Yjs) does.
//
//   cd apps/desktop && node ../server/src/test/resources/generate-fuzz-fixtures.mjs [seed sessions file]
//   pnpm format
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const Y = createRequire(`${process.cwd()}/`)('yjs')
const [seed = '1', count = '40', file] = process.argv.slice(2)
const hex = (bytes) => Buffer.from(bytes).toString('hex')

/** mulberry32: small, and the same everywhere. */
let state = Number(seed)
function random() {
  state = (state + 0x6d2b79f5) | 0
  let t = Math.imul(state ^ (state >>> 15), 1 | state)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const below = (n) => Math.floor(random() * n)
const pick = (list) => list[below(list.length)]

const WORDS = ['a', 'plan', '\n- ', '🐺', 'wörld', '漢字', '# ', 'x'.repeat(130)]
const VALUES = [null, true, 7, -1e12, 1.5, 'text', [1, ['deep', { a: [] }]], { b: { c: null } }]

/** One random edit of the kinds a document can hold. */
function edit(doc) {
  const text = doc.getText('content')
  const map = doc.getMap('meta')
  const list = doc.getArray('list')
  const some = (length) => [below(length), 1 + below(4)]
  const within = (length, [from, size]) => [from, Math.min(size, length - from)]
  const edits = [
    () => text.insert(below(text.length + 1), pick(WORDS)),
    () => text.insert(below(text.length + 1), pick(WORDS)),
    () => text.length && text.delete(...within(text.length, some(text.length))),
    () => text.length && text.delete(...within(text.length, some(text.length))),
    () => text.length && text.format(...within(text.length, some(text.length)), { bold: true }),
    () => text.insertEmbed(below(text.length + 1), { image: 'x.png' }),
    () => map.set(pick(['a', 'b']), pick(VALUES)),
    () => map.set('bytes', new Uint8Array([below(256), 255, 0])),
    () => map.delete(pick(['a', 'b'])),
    () => list.insert(below(list.length + 1), [pick(VALUES), pick(VALUES)]),
    () => list.insert(0, [pick([new Y.Map([['k', 1]]), new Y.Text('inner'), new Y.Array()])]),
    () => list.length && list.delete(below(list.length), 1),
    () => doc.getXmlFragment('xml').insert(0, [pick([new Y.XmlElement('p'), new Y.XmlText('hi')])]),
  ]
  doc.transact(() => {
    for (let i = 0; i <= below(3); i++) pick(edits)()
  })
}

function docWith(updates) {
  const doc = new Y.Doc()
  updates.forEach((update) => Y.applyUpdate(doc, update))
  return doc
}

/** Whether a document knows less when all it has of `replaced` is `snapshot`. */
function loses(snapshot, replaced) {
  const doc = docWith([snapshot])
  const before = Y.snapshot(doc)
  replaced.forEach((update) => Y.applyUpdate(doc, update))
  return !Y.equalSnapshots(before, Y.snapshot(doc))
}

function session() {
  const log = []
  const people = Array.from({ length: 1 + below(3) }, (_, i) => {
    const doc = new Y.Doc()
    doc.clientID = [1, 300, 4294967295][i]
    doc.on('update', (update, origin) => origin !== 'log' && log.push(update))
    return { doc, seen: 0 }
  })
  for (let i = 0; i < 4 + below(12); i++) {
    const person = pick(people)
    // Now and then somebody catches up with the log; until then they write offline.
    if (random() < 0.5) {
      log.slice(person.seen).forEach((update) => Y.applyUpdate(person.doc, update, 'log'))
      person.seen = log.length
    }
    edit(person.doc)
  }
  const replaced = log.slice(0, 1 + below(log.length))
  const some = () => log.filter(() => random() < 0.8)
  const full = Y.encodeStateAsUpdate(docWith(replaced))
  const snapshots = [
    // What a client answers that has the log, and perhaps more.
    { update: full, complete: true },
    { update: Y.encodeStateAsUpdate(docWith(log)), complete: true },
    // One that lacks something, or never applied it: gaps, and ranges in any order.
    { update: Y.encodeStateAsUpdate(docWith(some())) },
    { update: Y.encodeStateAsUpdate(docWith(replaced.slice(0, -1))) },
    { update: Y.mergeUpdates([...some(), replaced[0]]) },
  ]
  return {
    replaced: replaced.map(hex),
    snapshots: snapshots.map(({ update, complete = false }) => ({
      update: hex(update),
      complete,
      loses: loses(update, replaced),
    })),
  }
}

const sessions = Array.from({ length: Number(count) }, session)
const wrong = sessions.flatMap((s) => s.snapshots).filter((s) => s.complete && s.loses)
if (wrong.length > 0) throw new Error('A complete snapshot loses something: the script is wrong.')
const out = file ?? new URL('./fuzz-fixtures.json', import.meta.url).pathname
writeFileSync(out, `${JSON.stringify(sessions, null, 2)}\n`)
const lossy = sessions.flatMap((s) => s.snapshots).filter((s) => s.loses).length
console.log(`wrote ${sessions.length} sessions, ${lossy} snapshots that lose something, to ${out}`)
