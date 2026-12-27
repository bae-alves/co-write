/**
 * `text` with `\n` at the end of every line, whatever it had. An editor counts any line ending as one
 * character, so the text it is bound to must not have longer ones: every edit would be misplaced.
 */
export const withPlainEndings = (text: string): string => text.replace(/\r\n?/g, '\n')

/** `text`, which has plain line endings, with those most lines of `file` have. */
export function endedAs(file: string, text: string): string {
  const windows = file.match(/\r\n/g)?.length ?? 0
  const plain = (file.match(/\n/g)?.length ?? 0) - windows
  return windows > plain ? text.replace(/\n/g, '\r\n') : text
}
