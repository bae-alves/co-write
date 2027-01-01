import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { InstalledThemeIdSchema, MAX_THEME_BYTES, parseVsCodeTheme } from '@co-write/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createVsCodeThemes, type VsCodeThemes } from './vscode-themes'

/** In every file that must not be read. */
const SECRET = '#5ec2e7'
const secretTheme = { colors: { 'editor.background': SECRET } }

let home: string
let code: string
let oss: string
let themes: VsCodeThemes

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), 'co-write-themes-')))
  code = join(home, '.vscode/extensions')
  oss = join(home, '.vscode-oss/extensions')
  themes = createVsCodeThemes([code, oss])
})
afterEach(() => rm(home, { recursive: true, force: true }))

const write = async (path: string, content: unknown) => {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content))
  return path
}
/** An extension in `dir` with the themes of `contributed` and `files` by their path in it. */
async function extension(
  dir: string,
  contributed: unknown,
  files: Record<string, unknown> = {},
): Promise<string> {
  await write(join(dir, 'package.json'), { name: 'x', contributes: { themes: contributed } })
  for (const [path, content] of Object.entries(files)) await write(join(dir, path), content)
  return dir
}
const colored = (background: string, more: object = {}) => ({
  colors: { 'editor.background': background },
  ...more,
})

const names = async () => (await themes.list()).map(({ name }) => name)
const readNamed = async (name: string) => {
  const found = (await themes.list()).find((theme) => theme.name === name)
  if (!found) throw new Error(`${name} is not listed`)
  return parseVsCodeTheme(await themes.read(found.id))
}
/** What is thrown, with its message; fails if nothing is. */
const problemOf = (promise: Promise<unknown>) =>
  promise.then(
    (value) => Promise.reject(new Error(`It gave ${JSON.stringify(value)}`)),
    (error: Error) => error.message,
  )

describe('the themes of VS Code', () => {
  it('are none without VS Code', async () => {
    expect(await themes.list()).toEqual([])
  })

  it('are those of all extensions, by name', async () => {
    const themeOf = (label: string) => [{ label, path: './themes/a.json', uiTheme: 'vs-dark' }]
    await extension(join(code, 'b.rose-1.0.0'), themeOf('Rose'), {
      'themes/a.json': colored('#111'),
    })
    await extension(join(oss, 'a.ash-1.0.0'), themeOf('Ash'), { 'themes/a.json': colored('#222') })
    await extension(join(code, 'c.no-themes-1.0.0'), undefined)
    const listed = await themes.list()
    expect(listed.map(({ name }) => name)).toEqual(['Ash', 'Rose'])
    for (const theme of listed) {
      expect(Object.keys(theme).sort()).toEqual(['id', 'name']) // no path
      expect(InstalledThemeIdSchema.safeParse(theme.id).success).toBe(true)
    }
    expect((await readNamed('Rose')).colors).toEqual({ 'editor.background': '#111' })
    expect((await readNamed('Ash')).colors).toEqual({ 'editor.background': '#222' })
  })

  it('may be in an extension that is linked, as its author has it', async () => {
    const source = await extension(join(home, 'dev/rose'), [{ label: 'Rose', path: 'a.json' }], {
      'a.json': colored('#111'),
    })
    await mkdir(code, { recursive: true })
    await symlink(source, join(code, 'rose'))
    expect((await readNamed('Rose')).colors).toEqual({ 'editor.background': '#111' })
  })

  it('are listed once: of the newest version, and of the first folder', async () => {
    const rose = [{ label: 'Rose', path: 'a.json' }]
    await extension(join(oss, 'x.rose-2.0.0'), rose, { 'a.json': colored('#000') })
    await extension(join(code, 'x.rose-1.9.0'), rose, { 'a.json': colored('#190') })
    await extension(join(code, 'x.rose-1.10.0'), rose, { 'a.json': colored('#111') })
    expect(await names()).toEqual(['Rose'])
    expect((await readNamed('Rose')).colors).toEqual({ 'editor.background': '#111' })
  })

  it('leave out extensions that are broken, without losing the others', async () => {
    await write(join(code, 'a/package.json'), '{')
    await write(join(code, 'b/package.json'), 'null')
    await write(join(code, 'c/package.json'), { contributes: { themes: 'x' } })
    await write(join(code, 'd/package.json'), {
      contributes: { themes: [null, 7, {}, { path: 7 }] },
    })
    await write(join(code, 'e/readme.md'), 'x')
    await write(join(code, 'extensions.json'), [])
    await extension(join(code, 'f'), [{ label: 'Gone', path: 'gone.json' }])
    await extension(join(code, 'g'), [{ label: 'Rose', path: 'a.json' }], {
      'a.json': colored('#111'),
    })
    expect(await names()).toEqual(['Rose'])
  })

  it('are called like their file if the extension translates their name', async () => {
    await extension(
      join(code, 'x'),
      [
        { label: '%rose.label%', path: './themes/rose-color-theme.json' },
        { path: './themes/ash.jsonc' },
      ],
      { 'themes/rose-color-theme.json': colored('#111'), 'themes/ash.jsonc': colored('#222') },
    )
    expect(await names()).toEqual(['ash', 'rose'])
  })

  it('are given under the name they are listed by, and with the type of the extension', async () => {
    const file = colored('#111', { name: 'Something Else', type: 'dark' })
    await extension(
      join(code, 'x'),
      [
        { label: 'Day', path: 'a.json', uiTheme: 'vs' },
        { label: 'Bright Day', path: 'a.json', uiTheme: 'hc-light' },
        { label: 'Night', path: 'a.json', uiTheme: 'vs-dark' },
        { label: 'Black', path: 'a.json', uiTheme: 'hc-black' },
        { label: 'Unsaid', path: 'a.json' },
      ],
      { 'a.json': file },
    )
    for (const [name, type] of [
      ['Day', 'light'],
      ['Bright Day', 'light'],
      ['Night', 'dark'],
      ['Black', 'dark'],
      ['Unsaid', 'dark'],
    ] as const) {
      expect(await readNamed(name)).toMatchObject({ name, type })
    }
  })

  it('come with what they build on, as VS Code puts it together', async () => {
    const rule = (scope: string, foreground: string) => ({ scope, settings: { foreground } })
    await extension(join(code, 'x'), [{ label: 'Rose', path: './themes/rose.json' }], {
      'themes/rose.json': `{ // comments, and a comma at the end
        "include": "../base/dark.json",
        "colors": { "editor.background": "#111111", },
        "tokenColors": [${JSON.stringify(rule('string', '#333333'))}],
      }`,
      'base/dark.json': {
        include: './darkest.json',
        colors: { 'editor.background': '#222222', foreground: '#aaaaaa' },
        tokenColors: [rule('string', '#222222')],
      },
      'base/darkest.json': { colors: { foreground: '#000000', focusBorder: '#bbbbbb' } },
    })
    expect(await readNamed('Rose')).toEqual({
      name: 'Rose',
      type: 'dark',
      include: undefined,
      colors: { 'editor.background': '#111111', foreground: '#aaaaaa', focusBorder: '#bbbbbb' },
      tokenColors: [
        { scope: ['string'], settings: { foreground: '#222222' } },
        { scope: ['string'], settings: { foreground: '#333333' } },
      ],
    })
  })

  it('are looked for anew each time', async () => {
    const dir = await extension(join(code, 'x'), [{ label: 'Rose', path: 'a.json' }], {
      'a.json': colored('#111'),
    })
    const [rose] = await themes.list()
    await rm(dir, { recursive: true })
    expect(await themes.list()).toEqual([])
    expect(await problemOf(themes.read(rose!.id))).toContain('no longer')
  })
})

describe('an extension that is after something else', () => {
  /** Nothing of a file outside may be in what the page gets, nor in a message. */
  const expectNoTheme = async () => {
    for (const { id } of await themes.list()) {
      const answer = await themes.read(id).catch((error: Error) => error.message)
      expect(answer).not.toContain(SECRET)
    }
  }
  const outside = () => write(join(home, 'secret.json'), secretTheme)

  const LEADING_OUT = [
    '../../../secret.json',
    './themes/../../../../secret.json',
    '..',
    '.',
    '',
    '/etc/passwd',
    'C:\\secret.json',
    '..\\..\\..\\secret.json',
    'themes/a.json\0.json',
    'file:///etc/passwd',
  ]

  it.each(LEADING_OUT)('gets no theme at %j', async (path) => {
    await outside()
    await extension(join(code, 'x'), [{ label: 'Evil', path }], {
      'themes/a.json': colored('#111'),
    })
    expect(await names()).toEqual([])
  })

  it('gets no theme at the whole path of a file', async () => {
    await extension(join(code, 'x'), [{ label: 'Evil', path: await outside() }])
    expect(await names()).toEqual([])
  })

  it.each(LEADING_OUT)('can’t build on %j', async (include) => {
    await outside()
    await extension(join(code, 'x'), [{ label: 'Evil', path: 'themes/a.json' }], {
      'themes/a.json': { include, ...colored('#111') },
    })
    const [evil] = await themes.list()
    if (include === '') return void (await themes.read(evil!.id)) // as if there were none
    const problem = await problemOf(themes.read(evil!.id))
    expect(problem).not.toContain(SECRET)
    expect(problem).not.toContain('project') // which has nothing to do with it
  })

  it('can’t build on the whole path of a file', async () => {
    const include = await outside()
    await extension(join(code, 'x'), [{ label: 'Evil', path: 'a.json' }], { 'a.json': { include } })
    const [evil] = await themes.list()
    expect(await problemOf(themes.read(evil!.id))).not.toContain(SECRET)
  })

  it('gets nowhere through links, to files or folders', async () => {
    await outside()
    await write(join(home, 'secrets/b.json'), secretTheme)
    const dir = await extension(
      join(code, 'x'),
      [
        { label: 'File', path: 'link.json' },
        { label: 'Folder', path: 'folder/b.json' },
        { label: 'Include', path: 'a.json' },
      ],
      { 'a.json': { include: './link.json' } },
    )
    await symlink(join(home, 'secret.json'), join(dir, 'link.json'))
    await symlink(join(home, 'secrets'), join(dir, 'folder'))
    expect(await names()).toEqual(['Include'])
    await expectNoTheme()
  })

  it('can’t have its own description be another file', async () => {
    const manifest = { contributes: { themes: [{ label: SECRET, path: 'a.json' }] } }
    await write(join(home, 'package.json'), manifest)
    await write(join(code, 'x/a.json'), colored('#111'))
    await symlink(join(home, 'package.json'), join(code, 'x/package.json'))
    expect(await names()).toEqual([])
  })

  it('only gets to themes, whatever they are called', async () => {
    await write(join(code, 'x/run.sh'), secretTheme)
    await extension(join(code, 'x'), [
      { label: 'Script', path: 'run.sh' },
      { label: 'Linked', path: 'run.json' },
    ])
    await symlink('run.sh', join(code, 'x/run.json'))
    expect(await names()).toEqual([])
  })

  it('can’t make the app wait for what is no file, or read one that is too large', async () => {
    const dir = await extension(join(code, 'x'), [
      { label: 'Pipe', path: 'pipe.json' },
      { label: 'Folder', path: 'folder.json' },
      { label: 'Large', path: 'large.json' },
      { label: 'Full', path: 'full.json' },
    ])
    execFileSync('mkfifo', [join(dir, 'pipe.json')])
    await mkdir(join(dir, 'folder.json'))
    const full = JSON.stringify(colored('#111')).padEnd(MAX_THEME_BYTES)
    await write(join(dir, 'full.json'), full)
    await write(join(dir, 'large.json'), `${full} `)
    expect(await names()).toEqual(['Full'])
    await readNamed('Full')
  })

  it('can’t make the app wait for a description that is no file, or is too large', async () => {
    await mkdir(join(code, 'pipe'), { recursive: true })
    execFileSync('mkfifo', [join(code, 'pipe/package.json')])
    const manifest = JSON.stringify({ contributes: { themes: [{ label: 'L', path: 'a.json' }] } })
    await write(join(code, 'large/a.json'), colored('#111'))
    await write(join(code, 'large/package.json'), manifest.padEnd(MAX_THEME_BYTES + 1))
    expect(await names()).toEqual([])
  })

  it('can’t go in circles, nor on and on', async () => {
    const chain = (length: number) =>
      Object.fromEntries(
        Array.from({ length }, (_, index) => [
          `${length}-${index}.json`,
          index === length - 1 ? colored('#111') : { include: `./${length}-${index + 1}.json` },
        ]),
      )
    await extension(
      join(code, 'x'),
      [
        { label: 'Itself', path: 'self.json' },
        { label: 'Loop', path: 'a.json' },
        { label: 'Long', path: '6-0.json' },
        { label: 'Too Long', path: '7-0.json' },
      ],
      {
        'self.json': { include: './self.json' },
        'a.json': { include: './b.json' },
        'b.json': { include: './a.json' },
        ...chain(6),
        ...chain(7),
      },
    )
    expect((await readNamed('Long')).colors).toEqual({ 'editor.background': '#111' })
    for (const name of ['Itself', 'Loop', 'Too Long']) {
      expect(await problemOf(readNamed(name))).toContain('builds on too many files')
    }
  })

  it('has nothing but colors, scopes and its name handed on', async () => {
    await extension(join(code, 'x'), [{ label: 'Rose', path: 'a.json' }], {
      'a.json': `{
        "token": "ghp_secret", "__proto__": { "polluted": true },
        "colors": { "editor.background": "#111", "x": "url(https://evil.example)", "y": "#fff;}" },
        "tokenColors": "./other.tmTheme"
      }`,
    })
    const [rose] = await themes.list()
    expect(JSON.parse(await themes.read(rose!.id))).toEqual({
      name: 'Rose',
      type: 'dark',
      colors: { 'editor.background': '#111' },
      tokenColors: [],
    })
    expect({}).not.toHaveProperty('polluted')
  })

  it('has a name that is one short line', async () => {
    await extension(
      join(code, 'x'),
      [{ label: `a\n\u202eb${'c'.repeat(10_000)}`, path: 'a.json' }],
      {
        'a.json': colored('#111'),
      },
    )
    expect(await names()).toEqual([`ab${'c'.repeat(62)}`])
  })

  it('is not told what is wrong by paths of this machine', async () => {
    const dir = await extension(
      join(code, 'x'),
      [
        { label: 'Gone', path: 'a.json' },
        { label: 'Links', path: 'b.json' },
      ],
      { 'a.json': { include: './gone.json' }, 'b.json': { include: './circle.json' } },
    )
    await symlink('circle.json', join(dir, 'circle.json'))
    for (const name of ['Gone', 'Links']) {
      expect(await problemOf(readNamed(name))).not.toContain(home)
    }
  })
})
