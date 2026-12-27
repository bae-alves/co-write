const EXTERNAL = new Set(['http:', 'https:', 'mailto:'])

/** Whether `url` is something to hand to the user's browser or mail program, and nothing else. */
export function isExternalUrl(url: string): boolean {
  return URL.canParse(url) && EXTERNAL.has(new URL(url).protocol)
}
