/**
 * Puts a throwaway instance under load with k6. It fails when a limit in load.js is broken, or when
 * the server keeps memory after everyone has left. Results are in `report/`. From the repository:
 *
 *   docker build -t ghcr.io/bae-alves/co-write-server:ci apps/server
 *   node apps/server/k6/run.mjs smoke|load|spike|soak [port]
 *
 * A soak takes an hour, or as many `MINUTES` as you say. Only compare numbers from the same, quiet
 * machine: k6 runs next to the server, and every keystroke is a commit, so the disk counts.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { docker, withInstance } from '../instance.mjs'
import { GC_OPTIONS, heapInUse } from './heap.mjs'

const K6 = 'grafana/k6:2.4.0'
const MAX_GROWTH_MB = 16
const project = 'co-write-k6'
const [profile = 'smoke', port = '8080'] = process.argv.slice(2)
const here = import.meta.dirname
const report = join(here, 'report')

/** The next full collection: 10 s after the last thing the server had to do. */
async function nextHeap(serverLog) {
  const before = heapInUse(serverLog()).length
  for (let i = 0; i < 60; i++) {
    const heap = heapInUse(serverLog())
    if (heap.length > before) return heap.at(-1)
    await sleep(1000)
  }
  throw new Error('The server did not log a full collection.')
}

async function load({ target, serverLog }) {
  mkdirSync(report, { recursive: true })
  const idle = await nextHeap(serverLog)
  const status = docker(
    ...['run', '--rm', '--network', `${project}_default`, ...(process.stdout.isTTY ? ['-t'] : [])],
    ...['--user', `${process.getuid()}:${process.getgid()}`],
    ...['-v', `${here}:/k6:ro`, '-v', `${report}:/report`],
    ...[
      '-e',
      `TARGET=${target}`,
      '-e',
      `PROFILE=${profile}`,
      '-e',
      `MINUTES=${process.env.MINUTES ?? ''}`,
    ],
    ...['-e', 'K6_WEB_DASHBOARD=true', '-e', `K6_WEB_DASHBOARD_EXPORT=/report/${profile}.html`],
    ...[K6, 'run', '--no-usage-report', `--summary-export=/report/${profile}.json`, '/k6/load.js'],
  )
  const heap = await nextHeap(serverLog)
  writeFileSync(join(report, `${profile}.log`), serverLog())
  console.log(`Heap in use: ${idle} MB before, ${heap} MB after everyone left.`)
  if (status !== 0) return status
  if (heap - idle <= MAX_GROWTH_MB) return 0
  console.error(`That is more than ${MAX_GROWTH_MB} MB. Does something keep the rooms or sessions?`)
  return 1
}

process.exitCode = await withInstance({ project, port, javaOptions: GC_OPTIONS }, load)
