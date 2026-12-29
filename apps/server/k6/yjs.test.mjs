// The codec against the real Yjs, which is installed for the desktop. Part of `pnpm test`.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  append,
  decodeFrame,
  decodeUpdate,
  encodeAwareness,
  encodeState,
  encodeSync,
  merge,
} from './yjs.js'

const require = createRequire(join(import.meta.dirname, '../../desktop/'))
const Y = require('yjs')
const { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } = require('y-protocols/awareness')

const LONG = 'x'.repeat(300) // lengths and clocks of more than one byte

test('Yjs reads what an editor types', () => {
  const doc = new Y.Doc()
  for (const [client, clock, text] of [
    [7, 0, 'Hello'],
    [7, 5, ' wörld 🐺'],
    [300, 0, LONG],
    [300, 300, '!'],
  ]) {
    Y.applyUpdate(doc, append(client, clock, text))
  }
  assert.equal(doc.store.pendingStructs, null)
  assert.deepEqual(Y.decodeStateVector(Y.encodeStateVector(doc)), new Map([[7, 14], [300, 301]])) // prettier-ignore
  assert.match(doc.getText('content').toString(), /Hello wörld 🐺/)
})

test('a full state is the same document as the updates it replaces', () => {
  const updates = [append(7, 0, 'one'), append(300, 0, LONG), append(7, 3, ' two')]
  const typed = new Y.Doc()
  const state = new Map()
  for (const update of updates) {
    Y.applyUpdate(typed, update)
    assert.equal(merge(state, update), true)
  }
  const restored = new Y.Doc()
  Y.applyUpdate(restored, encodeState(state))
  assert.equal(restored.getText('content').toString(), typed.getText('content').toString())
  assert.deepEqual(Y.encodeStateVector(restored), Y.encodeStateVector(typed))
  assert.deepEqual(decodeUpdate(encodeState(state)), [
    { client: 300, clock: 0, text: LONG },
    { client: 7, clock: 0, text: 'one two' },
  ])
  assert.deepEqual(encodeState(new Map()), Y.encodeStateAsUpdate(new Y.Doc()))
})

test('merging skips what is known and tells when something is missing', () => {
  const state = new Map()
  assert.equal(merge(state, append(7, 0, 'abc')), true)
  assert.equal(merge(state, append(7, 0, 'abcde')), true)
  assert.equal(merge(state, append(7, 0, 'ab')), true)
  assert.equal(state.get(7), 'abcde')
  assert.equal(merge(state, append(7, 9, 'late')), false)
  assert.equal(state.get(7), 'abcde')
})

test('frames of the sync protocol', () => {
  assert.deepEqual([...encodeSync(0, new Uint8Array([0]))], [0, 0, 1, 0])
  const update = append(7, 0, LONG)
  assert.deepEqual(decodeFrame(encodeSync(2, update)), { type: 'sync', step: 2, payload: update })
})

test('presence is what y-protocols reads and writes', () => {
  const state = { user: { name: 'k6-1' }, at: 1234567890123 }
  const awareness = new Awareness(new Y.Doc())
  applyAwarenessUpdate(awareness, decodeFrame(encodeAwareness(300, 4, state)).payload, 'test')
  assert.deepEqual(awareness.getStates().get(300), state)

  const update = encodeAwarenessUpdate(awareness, [300])
  const frame = new Uint8Array([1, update.length, ...update])
  assert.deepEqual(decodeFrame(frame).entries, [{ client: 300, clock: 4, state }])
  awareness.destroy()
})
