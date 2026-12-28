/** Runs `task` after `ms`; returns a cancel function. Injected, so tests decide when. */
export type Schedule = (task: () => void, ms: number) => () => void

export const schedule: Schedule = (task, ms) => {
  const timer = setTimeout(task, ms)
  return () => clearTimeout(timer)
}
