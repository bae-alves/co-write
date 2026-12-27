export interface Size {
  readonly width: number
  readonly height: number
}

const STEPS = [
  0.05, 0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32,
] as const
const MIN_SCALE = STEPS[0]
export const MAX_SCALE = STEPS.at(-1)!

/** The scale at which all of `image` is visible in `box`. Small images are not enlarged. */
export function fitScale(image: Size, box: Size): number {
  if (box.width <= 0 || box.height <= 0) return 1
  return Math.min(1, box.width / image.width, box.height / image.height)
}

/** The next larger or smaller step. */
export function stepScale(scale: number, direction: 1 | -1): number {
  const next =
    direction === 1 ? STEPS.find((step) => step > scale) : STEPS.findLast((step) => step < scale)
  return next ?? scale
}

/** The scale after turning the wheel by `delta` pixels: notches of a mouse, or a touchpad's trickle. */
export function wheelScale(scale: number, delta: number): number {
  const next = scale * Math.exp(-Math.max(-25, Math.min(25, delta)) / 100)
  // A huge image may fit below the smallest step; the wheel must not jump away from there.
  return Math.min(MAX_SCALE, Math.max(Math.min(MIN_SCALE, scale), next))
}

/** Where an image lies on screen, along one axis. */
export interface Span {
  readonly start: number
  readonly length: number
}

/** How far to scroll so that what was at `point` before zooming is there again. */
export function shiftToKeep(point: number, before: Span, after: Span): number {
  if (before.length === 0) return 0
  const fraction = Math.max(0, Math.min(1, (point - before.start) / before.length))
  return after.start + fraction * after.length - (before.start + fraction * before.length)
}
