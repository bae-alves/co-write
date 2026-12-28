import type { Element, ElementContent, Root } from 'hast'
import { classesOf, eachElement, textOf } from './hast'

/** Quote marks, then any list markers, then the box: `> 1. [x] `. */
const BOX = /^([\s>]*(?:(?:[-+*]|\d{1,9}[.)])\s+)*\[)([ xX])\]\s/

/** Where the task box of a Markdown line is, and what to put in it to toggle it. */
export function toggledBox(line: string): { at: number; insert: string } | null {
  const [, before, state] = BOX.exec(line) ?? []
  if (before === undefined) return null
  return { at: before.length, insert: state === ' ' ? 'x' : ' ' }
}

const isElement = (node: ElementContent | undefined, ...tagNames: string[]): node is Element =>
  node?.type === 'element' && tagNames.includes(node.tagName)

/** Gives every task box its source line, for the preview to toggle, and a name. */
export function rehypeTasks() {
  return (tree: Root): void =>
    eachElement(tree, (item) => {
      if (!classesOf(item).includes('task-list-item')) return
      const content = item.children.find((node) => isElement(node, 'input', 'p'))
      const [box, ...rest] = isElement(content, 'p') ? content.children : item.children.slice()
      if (!isElement(box, 'input')) return
      const label = rest.filter((node) => !isElement(node, 'ul', 'ol'))
      const line = (label.find((node) => node.position) ?? item).position?.start.line
      box.properties = {
        ...box.properties,
        dataTask: line,
        ariaLabel: label.map(textOf).join('').trim(),
      }
    })
}
