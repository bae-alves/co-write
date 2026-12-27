import type { Root } from 'hast'
import { toHtml } from 'hast-util-to-html'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { grammarFor, loadGrammars } from './highlight'
import { renderMarkdown } from './markdown'

const fence = (language: string, code: string) => '```' + language + '\n' + code + '\n```\n'
const html = (markdown: string) => toHtml(renderMarkdown(markdown))
const load = (markdown: string) => loadGrammars(renderMarkdown(markdown))

describe('grammarFor', () => {
  it.each([
    ['ts', 'TypeScript'],
    ['JavaScript', 'JavaScript'],
    ['c++', 'C++'],
    ['c#', 'C#'],
    ['sh', 'Shell'],
    ['js{1,3}', 'JavaScript'],
    ['json,ignore', 'JSON'],
    ['py', 'Python'],
    ['rs', 'Rust'],
    ['yml', 'YAML'],
    ['svg', 'XML'],
    ['tex', 'LaTeX'],
  ])('knows %s', (name, language) => {
    expect(grammarFor(name)?.name).toBe(language)
  })

  it.each(['text', 'plaintext', 'mermaid', 'plantuml', 'math', '', '{', 'constructor'])(
    'does not guess what %j is',
    (name) => {
      expect(grammarFor(name)).toBeNull()
    },
  )
})

describe('loadGrammars', () => {
  it('loads what the code blocks need, once', async () => {
    const markdown = fence('rust', 'fn main() {}')
    expect(html(markdown)).toContain('<code class="language-rust">fn main() {}\n</code>')
    expect(await load(markdown)).toBe(true)
    expect(await load(markdown)).toBe(false)
    expect(html(markdown)).toContain('<span class="tok-keyword">fn</span>')
  })

  it('has nothing to do without code it knows', async () => {
    expect(await load('# text\n\n`inline`\n\n' + fence('mermaid', 'graph') + fence('', 'x'))).toBe(
      false,
    )
  })

  it('finds code blocks inside lists and quotes', async () => {
    expect(await load('- item\n\n  ```go\n  package a\n  ```\n')).toBe(true)
  })

  it('leaves a block plain when its grammar will not load', async () => {
    const lua = grammarFor('lua')
    if (!lua) throw new Error('expected a grammar')
    const failing = vi.spyOn(lua, 'load').mockRejectedValue(new Error('chunk is gone'))
    const markdown = fence('lua', 'local a = 1')
    expect(await load(markdown)).toBe(false)
    expect(html(markdown)).toContain('local a = 1\n</code>')
    failing.mockRestore()
    expect(await load(markdown)).toBe(true)
  })
})

describe('highlighted code', () => {
  beforeAll(async () => {
    await load(fence('ts', '') + fence('html', '') + fence('yaml', '') + fence('sh', ''))
  })

  const textOf = (tree: Root) => toHtml(tree).replace(/<[^>]*>/g, '')

  it('marks tokens and keeps every character', () => {
    const code = 'const a: number = f("x") // hi\n\n\tclass B {}'
    const tree = renderMarkdown(fence('ts', code))
    const out = toHtml(tree)
    expect(out).toContain('<pre data-line="1"><code class="language-ts">')
    expect(out).toContain('<span class="tok-keyword">const</span>')
    expect(out).toContain('tok-function')
    expect(textOf(tree)).toBe(code + '\n')
  })

  it('escapes markup in code', () => {
    const out = html(fence('html', '<img src=x onerror=alert(1)>'))
    expect(out).not.toContain('<img')
    expect(out).toContain('tok-')
  })

  it('also highlights front matter shown as YAML', () => {
    expect(html('---\nauthor:\n  name: Ana\n---\n')).toMatch(/front-matter.*tok-/s)
  })

  it('takes both kinds of grammar, Lezer and stream based', () => {
    expect(html(fence('sh', 'if true; then ls; fi'))).toContain('tok-keyword')
  })

  it('reuses the highlighting of code that did not change', () => {
    const code = (tree: Root) => {
      const [pre] = tree.children
      return pre?.type === 'element' ? pre.children[0] : undefined
    }
    const first = code(renderMarkdown(fence('ts', 'let a = 1')))
    expect(code(renderMarkdown(fence('ts', 'let a = 1') + '\nmore'))).toBe(first)
    expect(code(renderMarkdown(fence('ts', 'let a = 2')))).not.toBe(first)
  })
})
