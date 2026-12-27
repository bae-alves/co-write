import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { markdownLanguage } from '@codemirror/lang-markdown'
import { syntaxTree } from '@codemirror/language'
import type { EditorState, Extension } from '@codemirror/state'
import { languageNames } from './highlight'
import { encodeLink } from './links'
import { headingsOf, type Heading } from './markdown'
import { inCode } from './markdown-syntax'

/** What links in the open document could lead to. */
export interface LinkTargets {
  /** Paths from the open file. */
  targets(kind: 'link' | 'image'): readonly string[]
  /** Of another file; `path` is as a link names it. */
  headingsIn(path: string): Promise<readonly Heading[]>
}

/** The languages the preview does more with than colouring come first. */
const DRAWN: readonly Completion[] = [
  { label: 'mermaid', detail: 'Diagram' },
  { label: 'plantuml', detail: 'Diagram' },
  { label: 'svg', detail: 'Image' },
  { label: 'math', detail: 'Formula' },
].map((option) => ({ ...option, boost: 1 }))

const LANGUAGES: readonly Completion[] = [
  ...DRAWN,
  ...languageNames.map(({ name, language }) => ({ label: name, detail: language })),
]
const KNOWN = new Set(LANGUAGES.map(({ label }) => label))

/** The language of a code block, on the line that opens it. */
function completeLanguage({ state, pos, explicit }: CompletionContext): CompletionResult | null {
  const line = state.doc.lineAt(pos)
  const [, before, typed = ''] =
    /^([\s>]*(?:(?:[-+*]|\d+[.)])\s+)*(?:`{3,}|~{3,})\s*)([^\s`]*)$/.exec(
      state.sliceDoc(line.from, pos),
    ) ?? []
  if (before === undefined) return null
  // Enter takes what is offered, but after a bare fence or a full name it should begin a line.
  if (!explicit && (typed === '' || KNOWN.has(typed))) return null
  let block = syntaxTree(state).resolveInner(pos, -1)
  while (block.parent && block.name !== 'FencedCode') block = block.parent
  if (block.name !== 'FencedCode' || block.from < line.from) return null
  return {
    from: pos - typed.length,
    options: LANGUAGES,
    validFor: (text) => /^[\w+#.-]*$/.test(text) && !KNOWN.has(text),
  }
}

/** The `[` or `![` that `]` at `end` closes. */
function openingOf(text: string, end: number): 'link' | 'image' | null {
  const escaped = (at: number) => /\\*$/.exec(text.slice(0, at))![0].length % 2 === 1
  let depth = 0
  for (let at = end; at >= 0; at--) {
    if (escaped(at)) continue
    if (text[at] === ']') depth++
    else if (text[at] === '[' && --depth === 0) {
      return text[at - 1] === '!' && !escaped(at - 1) ? 'image' : 'link'
    }
  }
  return null
}

function isCode(state: EditorState, pos: number): boolean {
  const tree = syntaxTree(state)
  return inCode(tree, pos) || tree.resolveInner(pos, -1).name === 'InlineCode'
}

/** The path or the heading a link or an image names. */
function completeTarget(
  { state, pos }: CompletionContext,
  { targets, headingsIn }: LinkTargets,
): CompletionResult | null | Promise<CompletionResult | null> {
  const before = state.sliceDoc(state.doc.lineAt(pos).from, pos)
  const [, typed] = /\]\(([^\s()<>]*)$/.exec(before) ?? []
  if (typed === undefined || /^[a-z][a-z\d+.-]*:/i.test(typed) || isCode(state, pos)) return null
  const kind = openingOf(before, before.length - typed.length - 2)
  if (!kind) return null

  const hash = typed.indexOf('#')
  if (hash < 0) {
    const options = targets(kind).map((path) => ({ label: path, apply: encodeLink(path) }))
    if (options.length === 0) return null
    return { from: pos - typed.length, options, validFor: /^[^\s()<>#]*$/ }
  }
  if (kind === 'image') return null
  const offer = (headings: readonly Heading[]): CompletionResult | null =>
    headings.length === 0
      ? null
      : {
          from: pos - typed.length + hash + 1,
          options: headings.map(({ id, text }) => ({ label: id, detail: text })),
          validFor: /^[^\s()<>]*$/,
        }
  if (hash === 0) return offer(headingsOf(state.doc.toString()))
  return headingsIn(typed.slice(0, hash)).then(offer)
}

/** Completes link targets and the languages of code blocks. */
export const completeMarkdown = (targets: LinkTargets) => (context: CompletionContext) =>
  completeLanguage(context) ?? completeTarget(context, targets)

export const markdownCompletion = (targets: LinkTargets): Extension =>
  markdownLanguage.data.of({ autocomplete: completeMarkdown(targets) })
