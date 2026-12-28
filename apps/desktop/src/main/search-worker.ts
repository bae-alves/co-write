import { parentPort, workerData } from 'node:worker_threads'
import { searchFiles, type SearchJob } from './search'

for (const found of searchFiles(workerData as SearchJob)) parentPort!.postMessage(found)
