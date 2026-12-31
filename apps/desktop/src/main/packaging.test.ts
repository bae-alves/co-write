import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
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

describe('the launcher', () => {
  // Every type it lists may go to co-write, away from the program that people have for it: without
  // a default of their own, file managers take the first name in the alphabet.
  it('claims only Markdown', () => {
    expect(listed('mimeTypes')).toEqual(['text/markdown'])
  })
})

describe('installing from the source', () => {
  let root = ''
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  /** Runs the script in a home of its own. Nothing is built, and `xdg-mime` only notes what it is told. */
  function install() {
    root = mkdtempSync(join(tmpdir(), 'co-write-install-'))
    const [app, bin, home] = [join(root, 'app'), join(root, 'bin'), join(root, 'a home')]
    for (const folder of [join(app, 'dist/linux-unpacked'), join(app, 'resources'), bin, home])
      mkdirSync(folder, { recursive: true })
    cpSync(join(import.meta.dirname, '../../scripts/install-local.sh'), join(app, 'install/run.sh'))
    for (const file of ['dist/linux-unpacked/co-write', 'resources/icon.svg', 'resources/icon.png'])
      writeFileSync(join(app, file), '')
    const program = (name: string, text: string) =>
      writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 })
    program('pnpm', '')
    program('update-desktop-database', '')
    program('xdg-mime', '[ "$1" != default ] || echo "$2 $3" >> "$HOME/defaults"')
    const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin` }
    const again = () => execFileSync('sh', [join(app, 'install/run.sh')], { env })
    again()
    return {
      app,
      again,
      installed: join(home, '.local/opt/co-write'),
      entry: readFileSync(join(home, '.local/share/applications/co-write.desktop'), 'utf8'),
      defaults: readFileSync(join(home, 'defaults'), 'utf8'),
    }
  }

  it('claims only Markdown', () => {
    const { entry, defaults } = install()
    expect(entry).toContain('\nMimeType=text/markdown;\n')
    expect(defaults).toBe('co-write.desktop text/markdown\n')
  })

  it('starts from a home with a space in its name', () => {
    const { entry, installed } = install()
    expect(entry).toContain(`\nExec="${installed}/co-write" %U\n`)
  })

  it('keeps the version there is when the new one cannot be copied', () => {
    const { app, again, installed } = install()
    writeFileSync(join(installed, 'co-write'), 'old')
    rmSync(join(app, 'dist'), { recursive: true })
    expect(again).toThrow()
    expect(readFileSync(join(installed, 'co-write'), 'utf8')).toBe('old')
  })

  it('leaves nothing of the version before', () => {
    const { again, installed } = install()
    writeFileSync(join(installed, 'gone.pak'), '')
    again()
    expect(readdirSync(installed)).toEqual(['co-write'])
    expect(readdirSync(join(installed, '..'))).toEqual(['co-write'])
  })
})

describe('the packaged app', () => {
  it('runs nothing but co-write', () => {
    const fuses = /^electronFuses:\n((?: {2}.+\n)+)/m.exec(read('electron-builder.yml'))?.[1]
    expect(fuses?.trim().split(/\n */)).toEqual([
      'runAsNode: false',
      'enableNodeOptionsEnvironmentVariable: false',
      'enableNodeCliInspectArguments: false',
      'onlyLoadAppFromAsar: true',
    ])
  })
})

describe('the AppImage', () => {
  it('has a launcher that keeps the sandbox', () => {
    const appImage = /^appImage:\n((?: {2}.+\n)+)/m.exec(read('electron-builder.yml'))?.[1]
    // Any argument will do: with none, electron-builder puts --no-sandbox there.
    expect(appImage).toContain("  executableArgs: ['--']\n")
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
