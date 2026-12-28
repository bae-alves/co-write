import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(join(import.meta.dirname, '../..', path), 'utf8')

/** A list in electron-builder.yml. */
const listed = (name: string) =>
  new RegExp(`^ {2}${name}:\\n((?: {4}- .+\\n)+)`, 'm')
    .exec(read('electron-builder.yml'))?.[1]
    ?.split('\n')
    .flatMap((line) => (line ? [line.replace(/^ {4}- /, '')] : []))

/** The types that the .deb and the AppImage say co-write can open. */
const packaged = listed('mimeTypes')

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

describe('the .deb', () => {
  it('asks for the libraries that Electron is linked to, for systems without a desktop', () => {
    expect(listed('depends')).toEqual([
      ...['libgtk-3-0', 'libnotify4', 'libnss3', 'libxss1', 'libxtst6', 'xdg-utils'],
      ...['libatspi2.0-0', 'libuuid1', 'libsecret-1-0'],
      ...['libasound2t64 | libasound2', 'libgbm1'],
    ])
  })
})
