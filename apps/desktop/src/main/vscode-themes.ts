import { readdir, readFile } from 'node:fs/promises'
import { basename, join, posix } from 'node:path'
import {
  fileThemeName,
  MAX_THEME_BYTES,
  parseVsCodeTheme,
  themeName,
  type InstalledTheme,
  type VsCodeTheme,
} from '@co-write/shared'
import { z } from 'zod'
import { PathEscapeError, resolveInsideRoot } from './paths'
import { checkFile } from './project'
import { idOf } from './recent'

/** How many other files a theme can build on, each on the next. VS Code's own need two. */
const MAX_INCLUDES = 5

const ManifestSchema = z.object({ contributes: z.object({ themes: z.array(z.unknown()) }) })
const ContributionSchema = z.object({
  path: z.string(),
  label: z.string().optional(),
  uiTheme: z.string().optional(),
})

interface Found extends InstalledTheme {
  /** The folder of the extension, which nothing of the theme may be outside of. */
  readonly root: string
  readonly path: string
  readonly type: 'dark' | 'light'
}

export interface VsCodeThemes {
  /** By name, each once. */
  list(): Promise<InstalledTheme[]>
  /** A listed one as the text of a theme file that needs no other. Fails if it can't be read. */
  read(id: string): Promise<string>
}

/** The JSON file at `path` in the extension at `root`, which wrote that path and isn't trusted. */
async function jsonFile(root: string, path: string): Promise<string> {
  const absolute = await resolveInsideRoot(root, path)
  // Of the file itself: a link named .json may point at anything in the extension.
  if (!/\.jsonc?$/i.test(absolute)) throw new Error(`Not a theme: ${path}`)
  await checkFile(absolute, path, MAX_THEME_BYTES)
  return absolute
}

const readJson = async (root: string, path: string): Promise<string> =>
  new TextDecoder().decode(await readFile(await jsonFile(root, path)))

/** The themes of the extension at `root` that are there. None if it has none, or is broken. */
async function themesOf(root: string): Promise<Found[]> {
  const manifest = await readJson(root, 'package.json')
    .then((text) => ManifestSchema.safeParse(JSON.parse(text)).data)
    .catch(() => undefined)
  const found = (manifest?.contributes.themes ?? []).map(async (theme): Promise<Found[]> => {
    const { data } = ContributionSchema.safeParse(theme)
    if (!data) return []
    const { path, label = '', uiTheme } = data
    const absolute = await jsonFile(root, path).catch(() => null)
    if (absolute === null) return []
    const translated = /^%.*%$/.test(label) // by a file that isn't worth reading for this
    const name = themeName(translated ? '' : label, fileThemeName(basename(path)))
    const type = uiTheme === 'vs' || uiTheme === 'hc-light' ? 'light' : 'dark'
    return [{ id: idOf(`${absolute}\0${name}`), name, root, path, type }]
  })
  return (await Promise.all(found)).flat()
}

/** The theme at `path` together with what it builds on, the way VS Code does that. */
async function complete(
  root: string,
  path: string,
  includes = MAX_INCLUDES,
): Promise<Pick<VsCodeTheme, 'colors' | 'tokenColors'>> {
  const { include, colors, tokenColors } = parseVsCodeTheme(await readJson(root, path))
  if (include === undefined) return { colors, tokenColors }
  if (includes === 0) throw new Error('That theme builds on too many files')
  const base = await complete(root, posix.join(posix.dirname(path), include), includes - 1)
  return {
    colors: { ...base.colors, ...colors },
    tokenColors: [...base.tokenColors, ...tokenColors],
  }
}

/** The color themes of the VS Code extensions in `dirs`, looked for anew each time. */
export function createVsCodeThemes(dirs: readonly string[]): VsCodeThemes {
  const find = async (): Promise<Found[]> => {
    const extensions = await Promise.all(
      dirs.map(async (dir) => {
        const names = await readdir(dir).catch(() => [])
        // The newest version first: an update leaves the old one there for a while.
        names.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
        return names.map((name) => join(dir, name))
      }),
    )
    const all = (await Promise.all(extensions.flat().map(themesOf))).flat()
    const byName = new Map(all.reverse().map((theme) => [theme.name, theme])) // the first one wins
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  return {
    list: async () => (await find()).map(({ id, name }) => ({ id, name })),
    async read(id) {
      const theme = (await find()).find((other) => other.id === id)
      if (!theme) throw new Error('That theme is no longer there')
      const { root, path, name, type } = theme
      const content = await complete(root, path).catch((error: NodeJS.ErrnoException) => {
        // What the system says names whole paths, which are not for the page.
        const plain = error.code === undefined && !(error instanceof PathEscapeError)
        throw plain ? error : new Error('That theme can’t be read')
      })
      return JSON.stringify({ name, type, ...content })
    },
  }
}
