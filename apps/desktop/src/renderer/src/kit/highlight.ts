import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { classHighlighter, highlightCode, tagHighlighter, tags as t } from '@lezer/highlight'
import type { Element, ElementContent, Root } from 'hast'
import { classesOf, eachElement, replaceElements, textOf } from './hast'
import { fileName } from './links'

/**
 * The grammar for the language a code fence names: by name, alias or file extension (`py`).
 * CodeMirror's looser matching would take `text` for LaTeX, and so does its list of extensions.
 */
export function grammarFor(info: string): LanguageDescription | null {
  const [name] = /^[\w+#.-]+/.exec(info) ?? []
  if (!name || name === 'text') return null
  return (
    LanguageDescription.matchLanguageName(languages, name, false) ??
    LanguageDescription.matchFilename(languages, `.${name.toLowerCase()}`)
  )
}

/** The grammar for a file by its name; null for plain text (CodeMirror takes `.text` for LaTeX). */
export const grammarOfFile = (path: string): LanguageDescription | null =>
  /\.text$/i.test(path) ? null : LanguageDescription.matchFilename(languages, fileName(path))

/** Every name `grammarFor` knows a language by, with that of the language: `py`, `Python`. */
export const languageNames: readonly { readonly name: string; readonly language: string }[] =
  languages.flatMap((language) =>
    [...new Set([language.name.toLowerCase(), ...language.alias])]
      .filter((name) => /^[\w+#.-]+$/.test(name) && grammarFor(name) === language)
      .map((name) => ({ name, language: language.name })),
  )

function grammarOf(element: Element): LanguageDescription | null {
  if (element.tagName !== 'code') return null
  const language = classesOf(element).find((name) => name.startsWith('language-'))
  return language ? grammarFor(language.slice('language-'.length)) : null
}

/**
 * Loads the grammars the code blocks of a rendered document still lack. True if there are new
 * ones, so rendering it again will show more.
 */
export async function loadGrammars(tree: Root): Promise<boolean> {
  const missing = new Set<LanguageDescription>()
  eachElement(tree, (element) => {
    const grammar = grammarOf(element)
    if (grammar && !grammar.support) missing.add(grammar)
  })
  const loaded = await Promise.all(
    [...missing].map((grammar) =>
      grammar.load().then(
        () => true,
        () => false,
      ),
    ),
  )
  return loaded.includes(true)
}

/** The stable `tok-*` classes styles/prose.css colours, plus one for functions. */
const highlighters = [
  classHighlighter,
  tagHighlighter([
    { tag: [t.function(t.variableName), t.function(t.propertyName)], class: 'tok-function' },
  ]),
]

function highlight(code: Element): ElementContent[] {
  const parser = grammarOf(code)?.support?.language.parser
  if (!parser) return [code]
  const text = textOf(code)
  const children: ElementContent[] = []
  highlightCode(
    text,
    parser.parse(text),
    highlighters,
    (value, classes) => {
      const token: ElementContent = { type: 'text', value }
      children.push(
        classes
          ? {
              type: 'element',
              tagName: 'span',
              properties: { className: classes.split(' ') },
              children: [token],
            }
          : token,
      )
    },
    () => children.push({ type: 'text', value: '\n' }),
  )
  return [{ ...code, children }]
}

/** Highlights code blocks in the languages whose grammars are loaded. */
export const rehypeHighlight = () =>
  replaceElements((element) => {
    const grammar = grammarOf(element)
    return grammar?.support ? `${grammar.name} ${textOf(element)}` : null
  }, highlight)
