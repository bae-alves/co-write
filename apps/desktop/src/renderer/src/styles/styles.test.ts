import { describe, expect, it } from 'vitest'
import { COLOR_TOKENS } from '@/kit/vscode-theme'

/** The source of the renderer, by path. */
const files = import.meta.glob<string>(['../**/*.{ts,tsx,css}', '!../**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
  base: '../',
})
const read = (path: string) => {
  const text = files[`./${path}`]
  if (!text) throw new Error(`${path} is empty`)
  return text
}
const used = (css: string) =>
  new Set([...css.matchAll(/var\(--([\w-]+)/g)].map(([, name]) => name as string))
const set = (css: string) =>
  new Set([...css.matchAll(/--([\w-]+)\s*:/g)].map(([, name]) => name as string))
const missing = (wanted: Set<string>, there: Set<string>) =>
  [...wanted].filter((name) => !there.has(name))

const tokens = read('styles/tokens.css')
const prose = read('styles/prose.css')
const paper = /@media print \{\s*:root \{([^}]*)\}/.exec(read('styles/export.css'))?.[1] ?? ''

describe('stylesheets', () => {
  it('only use colors that every theme has', () => {
    const there = new Set([...COLOR_TOKENS, ...set(tokens)])
    expect(missing(used(read('styles.css') + tokens + prose), there)).toEqual([])
  })

  it('leave the colors themselves to the theme', () => {
    const own = set(tokens)
    expect(COLOR_TOKENS.filter((token) => own.has(token))).toEqual([])
  })

  it('have a color of its own on paper for everything a page shows', () => {
    expect(used(prose).size).toBeGreaterThan(15)
    expect(missing(used(prose), set(paper))).toEqual([])
    expect(paper).not.toContain('var(')
  })
})

it('has colors written down in few places only', () => {
  const allowed = [
    'features/document/intent.ts', // people, who look the same to everyone
    'kit/vscode-theme.ts', // what VS Code falls back to
    'styles/export.css', // paper
    'styles/tokens.css', // none, and the text on people's colors
  ]
  const colored = Object.entries(files)
    .filter(([, text]) => /#(?:[0-9a-f]{3,4}){1,2}\b(?!-)/i.test(text))
    .map(([path]) => path.replace('./', ''))
  expect(Object.keys(files).length).toBeGreaterThan(100)
  expect(colored.sort()).toEqual(allowed)
})
