import assert from 'node:assert/strict'
import { test } from 'node:test'
import { heapInUse } from './heap.mjs'

test('reads what is left after each full collection, in MB', () => {
  const log = `Picked up JAVA_TOOL_OPTIONS: -Xlog:gc
[0.005s][info][gc] Using G1
[1.234s][info][gc] GC(0) Pause Young (Normal) (G1 Evacuation Pause) 23M->5M(252M) 3.101ms
12:00:01.000 INFO  [main] d.cowrite.server - Database schema up to date (applied: nothing)
[12.001s][info][gc] GC(1) Pause Full (G1 Periodic Collection) 30M->9M(44M) 20.310ms
[80.500s][info][gc] GC(2) Pause Young (Concurrent Start) (G1 Humongous Allocation) 90M->40M(256M) 2ms
[99.001s][info][gc] GC(3) Pause Full (G1 Periodic Collection) 1200M->14M(64M) 31.020ms
`
  assert.deepEqual(heapInUse(log), [9, 14])
  assert.deepEqual(heapInUse(''), [])
})
