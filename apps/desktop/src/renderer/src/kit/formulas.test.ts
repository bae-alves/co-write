import type { Element, ElementContent, Root } from 'hast'
import { describe, expect, it, vi } from 'vitest'
import { rehypeFormulas } from './formulas'

const text = (value: string): ElementContent => ({ type: 'text', value })
const element = (tagName: string, children: ElementContent[], className?: string): Element => ({
  type: 'element',
  tagName,
  properties: className ? { className: [className] } : {},
  children,
})
const inline = (tex: string) => element('code', [text(tex)], 'math-inline')
const display = (tex: string) => element('pre', [element('code', [text(tex)], 'math-display')])
const root = (...children: Element[]): Root => ({ type: 'root', children })

function setup() {
  const render = vi.fn((formula: Element): ElementContent[] => [
    element('span', [text('rendered ' + formula.tagName)]),
  ])
  return { render, transform: rehypeFormulas(render) }
}

describe('rehypeFormulas', () => {
  it('replaces formulas at any depth and leaves the rest', () => {
    const { render, transform } = setup()
    const tree = root(element('p', [text('a '), inline('x'), element('code', [text('x')])]))
    transform(tree)
    expect(tree).toEqual(
      root(
        element('p', [
          text('a '),
          element('span', [text('rendered code')]),
          element('code', [text('x')]),
        ]),
      ),
    )
    expect(render).toHaveBeenCalledOnce()
  })

  it('renders each formula once, across the document and its next versions', () => {
    const { render, transform } = setup()
    transform(root(element('p', [inline('x'), inline('x'), inline('y')])))
    expect(render).toHaveBeenCalledTimes(2)
    transform(root(element('p', [inline('y'), inline('x'), inline('z')])))
    expect(render).toHaveBeenCalledTimes(3)
  })

  it('does not take a display formula for the same one inline', () => {
    const { render, transform } = setup()
    const tree = root(element('p', [inline('x')]), element('div', [display('x')]))
    transform(tree)
    expect(render).toHaveBeenCalledTimes(2)
    expect(tree.children[1]).toEqual(element('div', [element('span', [text('rendered pre')])]))
  })

  it('forgets formulas the document no longer has', () => {
    const { render, transform } = setup()
    transform(root(element('p', [inline('x')])))
    transform(root(element('p', [])))
    transform(root(element('p', [inline('x')])))
    expect(render).toHaveBeenCalledTimes(2)
  })
})
