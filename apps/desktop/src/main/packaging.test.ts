import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../..', path), 'utf8')

/** The types that the .deb and the AppImage say co-write can open. */
const packaged = /^ {2}mimeTypes:\n((?: {4}- \S+\n)+)/m
  .exec(read('electron-builder.yml'))![1]!
  .trim()
  .split(/\s*- /)
  .filter(Boolean)

describe('the launcher', () => {
  it('offers co-write for the kinds of files it opens', () => {
    expect(packaged).toEqual([
      ...['text/markdown', 'text/plain', 'application/json', 'application/yaml', 'text/yaml'],
      ...['application/toml', 'application/xml', 'text/xml', 'text/rtf', 'application/rtf'],
      'application/pdf',
    ])
  })

  it('does so, too, when installed from the source', () => {
    const script = read('scripts/install-local.sh')
    expect(/^MimeType=(.*);$/m.exec(script)?.[1]?.split(';')).toEqual(packaged)
    // It must not take over what other programs are the default for.
    expect(script.match(/^xdg-mime default .*$/gm)).toEqual([
      'xdg-mime default co-write.desktop text/markdown',
    ])
  })
})
