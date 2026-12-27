import type { Element, ElementContent, Root, RootContent } from 'hast'

export const classesOf = (node: ElementContent | undefined): string[] =>
  node?.type === 'element' ? [node.properties['className']].flat().map(String) : []

export function textOf(node: Root | RootContent): string {
  if (node.type === 'text') return node.value
  return 'children' in node ? node.children.map(textOf).join('') : ''
}

/** Calls `visit` for every element, parents first. */
export function eachElement(parent: Root | Element, visit: (element: Element) => void): void {
  for (const node of parent.children) {
    if (node.type !== 'element') continue
    visit(node)
    eachElement(node, visit)
  }
}

/**
 * A tree transform that replaces the elements `keyOf` gives a key with what `render` makes of
 * them. Rendering is slow and most of a document stays the same between two versions, so each run
 * reuses what the previous one rendered for the same key.
 */
export function replaceElements(
  keyOf: (element: Element) => string | null,
  render: (element: Element) => ElementContent[],
) {
  let known = new Map<string, ElementContent[]>()
  return (tree: Root): void => {
    const current = new Map<string, ElementContent[]>()
    const visit = (parent: Element | Root) => {
      parent.children = (parent.children as ElementContent[]).flatMap((node) => {
        if (node.type !== 'element') return [node]
        const key = keyOf(node)
        if (key === null) {
          visit(node)
          return [node]
        }
        const rendered = current.get(key) ?? known.get(key) ?? render(node)
        current.set(key, rendered)
        return rendered
      })
    }
    visit(tree)
    known = current
  }
}
