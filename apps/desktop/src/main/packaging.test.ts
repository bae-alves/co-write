import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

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
})

describe('installing from the source', () => {
  let root = ''
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  /**
   * Runs the script in a home of its own. Nothing is built, and `xdg-mime` is one that prefers the
   * program installed last, unless a type has a default of its own: what file managers may do.
   */
  function install(usual: Record<string, string>) {
    root = mkdtempSync(join(tmpdir(), 'co-write-install-'))
    const [app, bin, home] = [join(root, 'app'), join(root, 'bin'), join(root, 'home')]
    for (const folder of [join(app, 'dist/linux-unpacked'), join(app, 'resources'), bin, home])
      mkdirSync(folder, { recursive: true })
    cpSync(join(import.meta.dirname, '../../scripts/install-local.sh'), join(app, 'install/run.sh'))
    for (const file of ['dist/linux-unpacked/co-write', 'resources/icon.svg', 'resources/icon.png'])
      writeFileSync(join(app, file), '')
    const program = (name: string, text: string) =>
      writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 })
    program('pnpm', '')
    program('update-desktop-database', '')
    program(
      'xdg-mime',
      `chosen=$HOME/chosen; touch "$chosen"
if [ "$1" = default ]; then echo "$3 $2" >> "$chosen"; exit; fi
own=$(grep "^$3 " "$chosen" | tail -n 1 | cut -d ' ' -f 2)
if [ -n "$own" ]; then echo "$own"
elif grep -qs "^MimeType=.*$3;" "$HOME/.local/share/applications/co-write.desktop"; then echo co-write.desktop
else grep "^$3 " "$HOME/usual" | cut -d ' ' -f 2; fi`,
    )
    const lines = Object.entries(usual).map((entry) => `${entry.join(' ')}\n`)
    writeFileSync(join(home, 'usual'), lines.join(''))
    const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin` }
    const run = (file: string, ...args: string[]) =>
      execFileSync(file, args, { env, encoding: 'utf8' }).trim()
    run('sh', join(app, 'install/run.sh'))
    return {
      entry: readFileSync(join(home, '.local/share/applications/co-write.desktop'), 'utf8'),
      opens: (type: string) => run('xdg-mime', 'query', 'default', type),
    }
  }

  it('offers co-write for the same kinds of files', () => {
    const { entry } = install({})
    expect(/^MimeType=(.*);$/m.exec(entry)?.[1]?.split(';')).toEqual(packaged)
  })

  it('takes over Markdown, and nothing else that another program opens', () => {
    const others = (packaged ?? []).filter((type) => type !== 'text/markdown')
    const { opens } = install(
      Object.fromEntries(['text/markdown', ...others].map((type) => [type, 'other.desktop'])),
    )
    expect(opens('text/markdown')).toBe('co-write.desktop')
    expect(others.map(opens)).toEqual(others.map(() => 'other.desktop'))
  })

  it('leaves files that nothing opened to co-write', () => {
    expect(install({}).opens('application/toml')).toBe('co-write.desktop')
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
