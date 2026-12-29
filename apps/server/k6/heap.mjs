/**
 * A JVM with these options collects everything once it has had nothing to collect for 10 s, and
 * logs what is left. In between, how much memory it takes says nothing: it only cleans up when it
 * has to.
 */
export const GC_OPTIONS =
  '-XX:+UseG1GC -XX:G1PeriodicGCInterval=10000 -XX:-G1PeriodicGCInvokesConcurrent -Xlog:gc'

/** MB in use after each full collection in the log of the server, oldest first. */
export const heapInUse = (log) =>
  [...log.matchAll(/Pause Full .* \d+M->(\d+)M/g)].map((match) => Number(match[1]))
