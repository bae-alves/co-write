import { CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { describe, expect, it, vi } from 'vitest'
import { completeMarkdown, type LinkTargets } from './markdown-completion'
import { markedState } from './marked-state'

const files = { link: ['b.md', '../my notes.md', 'c.png'], image: ['c.png'] }

function setup() {
  const targets = {
    targets: vi.fn((kind: 'link' | 'image') => files[kind]),
    headingsIn: vi.fn(async (path: string) => [
      { id: 'setup', text: `Setup of ${path}`, level: 1, line: 1 },
    ]),
  } satisfies LinkTargets
  const source = completeMarkdown(targets)
  /** What is offered at the `¦`. */
  const complete = async (marked: string, explicit = false) => {
    const state = markedState(marked)
    const pos = state.selection.main.head
    return (await source(new CompletionContext(state, pos, explicit))) as CompletionResult | null
  }
  const labels = async (marked: string, explicit?: boolean) =>
    (await complete(marked, explicit))?.options.map((option) => option.label) ?? null
  return { ...targets, complete, labels }
}

describe('link targets', () => {
  it.each([
    ['right after the bracket', 'see [a](¦)'],
    ['before the bracket is closed', 'see [a](¦'],
    ['for a link without text', '[](¦)'],
    ['with brackets in the text', '[a [b] \\] c](¦)'],
    ['in a list', '- [a](¦)'],
    ['after text with an image in brackets', '[a ![b] c](¦)'],
    ['after an exclamation mark of the text', '\\![a](¦)'],
  ])('are offered %s', async (_name, text) => {
    expect(await setup().labels(text)).toEqual(files.link)
  })

  it.each([
    ['', '![](¦)'],
    [' in a link', '[![a](¦)](b)'],
  ])('are only images for an image%s', async (_name, text) => {
    expect(await setup().labels(text)).toEqual(files.image)
  })

  it('replace what is typed of the path, escaped where a link needs it', async () => {
    const result = await setup().complete('[a](../my¦)')
    expect(result).toMatchObject({ from: 4 })
    expect(result?.options[1]).toMatchObject({ label: '../my notes.md', apply: '../my%20notes.md' })
  })

  it.each([
    ['after the path', '[a](b.md ¦)'],
    ['in a title', '[a](b.md "¦")'],
    ['after the link', '[a](b.md)¦'],
    ['in text', 'a (¦)'],
    ['in brackets of their own', '[a] (¦)'],
    ['without an opening bracket', 'a](¦)'],
    ['in inline code', '`[a](¦)`'],
    ['in a code block', '```\n[a](¦)\n```'],
    ['for an escaped bracket', '\\[a](¦)'],
    ['for a web address', '[a](https://b.md¦)'],
  ])('are not offered %s', async (_name, text) => {
    expect(await setup().complete(text)).toBeNull()
  })

  it('are nothing if there is none', async () => {
    const { complete, targets } = setup()
    targets.mockReturnValue([])
    expect(await complete('[a](¦)')).toBeNull()
  })
})

describe('headings', () => {
  it('of the text itself follow a #', async () => {
    const { complete, headingsIn } = setup()
    const result = await complete('# One\n\n## Two *x*\n\n[a](#t¦)')
    expect(result?.from).toBe(24)
    expect(result?.options).toMatchObject([
      { label: 'one', detail: 'One' },
      { label: 'two-x', detail: 'Two x' },
    ])
    expect(headingsIn).not.toHaveBeenCalled()
  })

  it('of another file follow its path and a #', async () => {
    const { complete, headingsIn } = setup()
    const result = await complete('[a](../my%20notes.md#¦)')
    expect(headingsIn).toHaveBeenCalledExactlyOnceWith('../my%20notes.md')
    expect(result).toMatchObject({ from: 21, options: [{ label: 'setup' }] })
  })

  it('are nothing if there is none', async () => {
    expect(await setup().complete('[a](#¦)')).toBeNull()
  })

  it.each(['![a](#¦)', '![a](b.svg#¦)'])('are not offered for an image: %s', async (text) => {
    expect(await setup().complete('# One\n\n' + text)).toBeNull()
  })
})

describe('languages', () => {
  it.each(['```j¦', '- ```j¦\n  x\n  ```', '> ~~~j¦', '`````j¦\n`````'])(
    'are offered in %j',
    async (text) => {
      const labels = await setup().labels(text)
      expect(labels).toEqual(
        expect.arrayContaining(['javascript', 'js', 'json', 'mermaid', 'math']),
      )
    },
  )

  it('name each language once, with the ones the preview draws first', async () => {
    const result = (await setup().complete('```x¦'))!
    const labels = result.options.map((option) => option.label)
    expect(new Set(labels).size).toBe(labels.length)
    const boosted = result.options.filter((option) => option.boost).map((option) => option.label)
    expect(boosted).toEqual(['mermaid', 'plantuml', 'svg', 'math'])
    expect(labels.filter((label) => /[^\w+#.-]/.test(label))).toEqual([])
    expect(result.options.find((option) => option.label === 'rb')?.detail).toBe('Ruby')
  })

  it('wait for a letter or for Ctrl+Space, as Enter should begin a line there', async () => {
    const { labels } = setup()
    expect(await labels('```¦')).toBeNull()
    expect(await labels('```¦', true)).toContain('js')
  })

  it('go away once a language is there, so that Enter begins a line again', async () => {
    const { complete, labels } = setup()
    expect(await labels('```js¦')).toBeNull()
    const { validFor } = (await complete('```j¦'))!
    const stays = (text: string) => (validFor as (text: string) => boolean)(text)
    expect([stays('jso'), stays('json'), stays('js x')]).toEqual([true, false, false])
  })

  it.each([
    ['in the code', '```js\nj¦\n```'],
    ['where the code ends', '```js\nx\n```j¦'],
    ['after the language', '```js j¦'],
    ['in text', 'j¦'],
    ['in indented code', '    ```j¦'],
  ])('are not offered %s', async (_name, text) => {
    expect(await setup().complete(text)).toBeNull()
  })
})
