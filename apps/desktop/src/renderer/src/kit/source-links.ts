import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'

const HOLDERS = new Set(['Link', 'Image', 'Autolink', 'LinkReference'])

/** The address `[label]: address` defines, looked up as Markdown does: ignoring case. */
function definition(state: EditorState, label: string): string | null {
  const wanted = label.toLowerCase()
  let found: string | null = null
  syntaxTree(state).iterate({
    enter: ({ name, node }) => {
      if (found !== null) return false
      if (name !== 'LinkReference') return
      const labelNode = node.getChild('LinkLabel')
      const url = node.getChild('URL')
      if (!labelNode || !url) return
      if (state.sliceDoc(labelNode.from + 1, labelNode.to - 1).toLowerCase() === wanted) {
        found = state.sliceDoc(url.from, url.to)
      }
    },
  })
  return found
}

/** What GFM makes of a bare address: `www.` and mail addresses get their scheme. */
function withScheme(address: string): string {
  if (/^www\./i.test(address)) return `http://${address}`
  return /^[^\s:/@]+@[^\s:/@]+$/.test(address) ? `mailto:${address}` : address
}

/** The address of the Markdown link at `pos`, as written; null if there is none. */
export function linkAt(state: EditorState, pos: number): string | null {
  for (
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos);
    node;
    node = node.parent
  ) {
    const text = ({ from, to }: SyntaxNode) => state.sliceDoc(from, to)
    if (node.name === 'URL' && !HOLDERS.has(node.parent?.name ?? '')) return withScheme(text(node))
    if (!HOLDERS.has(node.name)) continue
    const url = node.getChild('URL')
    if (url) {
      const address = text(url).replace(/^<(.*)>$/, '$1')
      return node.name === 'Autolink' ? withScheme(address) : address
    }
    // `[text][label]`, or `[label][]` and `[label]`, where the text is the label.
    const label = node.getChild('LinkLabel')
    const named = label ? text(label).slice(1, -1) : ''
    const own = /^!?\[(.*?)\]/s.exec(text(node))?.[1] ?? ''
    return definition(state, named || own)
  }
  return null
}
