import { isHexColor } from '@co-write/shared'

/** Red, green, blue and how solid it is, each up to 255. */
type Channels = readonly [number, number, number, number]

function channels(color: string): Channels {
  if (!isHexColor(color)) throw new Error(`Not a color: ${color}`)
  const digits = color.slice(1)
  const long = digits.length < 6 ? [...digits].map((digit) => digit + digit).join('') : digits
  const at = (index: number) => parseInt(long.slice(index, index + 2), 16)
  return [at(0), at(2), at(4), long.length === 8 ? at(6) : 255]
}

/** Always 6 digits, or 8 if it is see-through. Made of numbers alone, so it is safe in a stylesheet. */
const write = ([red, green, blue, alpha]: Channels): string =>
  `#${[red, green, blue, ...(alpha < 255 ? [alpha] : [])]
    .map((value) => Math.round(value).toString(16).padStart(2, '0'))
    .join('')}`

export const rewrite = (color: string): string => write(channels(color))

/** The solid color that `color` looks like on top of `below`. */
export function flatten(color: string, below: string): string {
  const [red, green, blue, alpha] = channels(color)
  const under = channels(below)
  const blend = (value: number, index: 0 | 1 | 2) =>
    (value * alpha + under[index] * (255 - alpha)) / 255
  return write([blend(red, 0), blend(green, 1), blend(blue, 2), 255])
}

/** `color`, with `amount` of it left (up to 1). */
export function fade(color: string, amount: number): string {
  const [red, green, blue] = channels(color)
  return write([red, green, blue, Math.round(amount * 255)])
}

/** `amount` of `color` (up to 1) in `base`. */
export const mix = (color: string, base: string, amount: number): string =>
  flatten(fade(color, amount), base)

/** From 0, black, to 1, white, as WCAG defines it. */
export function luminance(color: string): number {
  const [red, green, blue] = channels(color)
  const linear = (value: number) => {
    const part = value / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}

/** How well one can be read on the other: from 1 to 21, as WCAG defines it. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

/** How far apart two colors are, in steps of a channel. Unlike `contrast`, it sees the hue. */
export function distance(a: string, b: string): number {
  const [one, other] = [channels(a), channels(b)]
  return Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2])
}
