import { autocompletion, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { xml } from '@codemirror/lang-xml'
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from '@codemirror/language'
import {
  gotoLine,
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from '@codemirror/search'
import { Compartment, EditorSelection, EditorState, Prec, type Extension } from '@codemirror/state'
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view'
import type { TextKind } from '@co-write/shared'
import { tags as t } from '@lezer/highlight'
import { formulaSyntax } from './formula-syntax'
import { grammarFor, grammarOfFile } from './highlight'
import { rtfSyntax } from './rtf-syntax'
import type { Settings } from './settings'
import { themeOf } from './themes'

/** Some of a color of the theme. */
const tint = (token: string, percent: number) =>
  `color-mix(in srgb, var(--${token}) ${percent}%, transparent)`

/** In the colors of the theme, which the page sets: an open editor follows without being told. */
const editorTheme = EditorView.theme({
  '&': {
    color: 'var(--foreground)',
    backgroundColor: 'var(--background)',
    height: '100%',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.65',
  },
  '.cm-content': { caretColor: 'var(--primary)', padding: '16px 0 40vh' },
  '.cm-line': { padding: '0 24px 0 12px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--primary)', borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'var(--selection)' },
  '.cm-selectionMatch': { backgroundColor: tint('primary', 13.33) },
  '.cm-searchMatch': { backgroundColor: tint('warning', 20) },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: tint('warning', 33.33) },
  '.cm-activeLine': { backgroundColor: tint('raised', 53.33) },
  '.cm-gutters': {
    backgroundColor: 'var(--background)',
    color: 'var(--muted-foreground)',
    border: 'none',
    paddingLeft: '8px',
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--subtle-foreground)' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '3ch' },
  '.cm-foldGutter .cm-gutterElement': { cursor: 'pointer' },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--raised)',
    color: 'var(--subtle-foreground)',
    border: 'none',
    padding: '0 6px',
  },
  '&.cm-focused .cm-matchingBracket': {
    backgroundColor: 'var(--raised)',
    outline: '1px solid var(--subtle-foreground)',
  },
  '.cm-panels': { backgroundColor: 'var(--surface)', color: 'var(--foreground)', border: 'none' },
  '.cm-panels.cm-panels-top': { borderBottom: 'none' },
  '.cm-panels.cm-panels-bottom': { borderTop: 'none' },
  '.cm-panel.cm-search, .cm-panel.cm-dialog': { padding: '6px 10px' },
  '.cm-panel input, .cm-panel button': {
    backgroundColor: 'var(--raised)',
    color: 'var(--foreground)',
    border: 'none',
    borderRadius: '4px',
    backgroundImage: 'none',
  },
  '.cm-panel input:focus': { outline: '1px solid var(--primary)' },
  '.cm-panel label': { color: 'var(--subtle-foreground)' },
  '.cm-tooltip': { backgroundColor: 'var(--raised)', color: 'var(--foreground)', border: 'none' },
  '.cm-ySelectionInfo': {
    fontFamily: 'var(--font-sans, system-ui)',
    fontWeight: '600',
    color: 'var(--on-person)',
    padding: '1px 4px',
    borderRadius: '3px 3px 3px 0',
    opacity: '1',
  },
})

/** The theme's syntax colors, mapped onto Lezer's tags (Markdown first, then embedded code). */
const editorHighlight = HighlightStyle.define([
  // Markdown
  { tag: t.heading, color: 'var(--markup-heading)', fontWeight: '700' },
  { tag: t.heading1, color: 'var(--markup-heading)', fontWeight: '700', fontSize: '1.2em' },
  { tag: t.heading2, color: 'var(--markup-heading)', fontWeight: '700', fontSize: '1.1em' },
  { tag: t.strong, color: 'var(--markup-strong)', fontWeight: '700' },
  { tag: t.emphasis, color: 'var(--markup-emphasis)', fontStyle: 'italic' },
  { tag: t.strikethrough, color: 'var(--syntax-keyword)', textDecoration: 'line-through' },
  { tag: t.link, color: 'var(--link)' },
  { tag: t.url, color: 'var(--link-active)', textDecoration: 'underline' },
  { tag: t.monospace, color: 'var(--markup-code)' },
  { tag: t.quote, color: 'var(--subtle-foreground)', fontStyle: 'italic' },
  { tag: t.list, color: 'var(--markup-list)' },
  { tag: t.contentSeparator, color: 'var(--muted-foreground)' },
  { tag: [t.processingInstruction, t.labelName], color: 'var(--subtle-foreground)' },
  // Code (fenced blocks highlighted through @codemirror/language-data)
  {
    tag: [t.comment, t.lineComment, t.blockComment, t.docComment],
    color: 'var(--syntax-comment)',
    fontStyle: 'italic',
  },
  { tag: [t.punctuation, t.bracket, t.separator, t.meta], color: 'var(--syntax-punctuation)' },
  { tag: [t.string, t.special(t.string), t.regexp, t.escape], color: 'var(--syntax-string)' },
  { tag: [t.attributeName], color: 'var(--syntax-string)' },
  {
    tag: [
      t.keyword,
      t.controlKeyword,
      t.modifier,
      t.operatorKeyword,
      t.definitionKeyword,
      t.moduleKeyword,
    ],
    color: 'var(--syntax-keyword)',
  },
  { tag: [t.macroName, t.tagName, t.angleBracket], color: 'var(--syntax-keyword)' },
  { tag: t.deleted, color: 'var(--syntax-keyword)' },
  { tag: t.inserted, color: 'var(--syntax-inserted)' },
  { tag: t.invalid, color: 'var(--destructive)', textDecoration: 'underline' },
  {
    tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName)],
    color: 'var(--syntax-type)',
  },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.definition(t.function(t.variableName)),
    ],
    color: 'var(--syntax-function)',
  },
  {
    tag: [t.variableName, t.propertyName, t.self, t.definition(t.variableName)],
    color: 'var(--syntax-variable)',
  },
  {
    tag: [t.number, t.bool, t.atom, t.null, t.constant(t.variableName), t.annotation],
    color: 'var(--syntax-constant)',
  },
])

const settingsCompartment = new Compartment()

function settingsExtensions(settings: Settings): Extension[] {
  return [
    EditorView.darkTheme.of(themeOf(settings).dark),
    EditorView.editorAttributes.of({ style: `font-size: ${settings.fontSize}px` }),
    // CodeMirror turns the browser's spellcheck off by default.
    EditorView.contentAttributes.of({ spellcheck: String(settings.spellcheck) }),
    EditorState.tabSize.of(settings.tabSize),
    indentUnit.of(settings.insertSpaces ? ' '.repeat(settings.tabSize) : '\t'),
    ...(settings.lineNumbers ? [lineNumbers()] : []),
    ...(settings.wrap ? [EditorView.lineWrapping] : []),
  ]
}

/** Applies changed settings to an open editor; text, cursors and history stay as they are. */
export function applyEditorSettings(view: EditorView, settings: Settings): void {
  view.dispatch({ effects: settingsCompartment.reconfigure(settingsExtensions(settings)) })
}

/** Ctrl+H: the search panel, in its replace field. Read-only documents only have a find field. */
export function openReplacePanel(view: EditorView): boolean {
  openSearchPanel(view)
  const field = (name: string) =>
    view.dom.querySelector<HTMLInputElement>(`.cm-search input[name=${name}]`)
  const target = field('replace') ?? field('search')
  target?.focus()
  target?.select()
  return true
}

/** Brackets that close themselves in prose. No `'`: it is an apostrophe far more often. */
const markdownBrackets = markdownLanguage.data.of({
  closeBrackets: { brackets: ['(', '[', '{', '"', '`', '*', '_'] },
})

/**
 * A space typed in an empty `*|*` or `_|_` drops the closer that was added: this is a bullet or a
 * product, since emphasis never starts with a space.
 */
const dropUnusedCloser = EditorView.inputHandler.of((view, _from, _to, text) => {
  const { state } = view
  const char = (at: number) => (at < 0 ? '' : state.sliceDoc(at, at + 1))
  const inEmptyPair = state.selection.ranges.every(({ empty, head }) => {
    const marker = char(head - 1)
    return (
      empty &&
      (marker === '*' || marker === '_') &&
      char(head) === marker &&
      char(head - 2) !== marker &&
      char(head + 1) !== marker
    )
  })
  if (text !== ' ' || state.readOnly || !inEmptyPair) return false
  view.dispatch(
    state.changeByRange(({ head }) => ({
      changes: { from: head, to: head + 1, insert: ' ' },
      range: EditorSelection.cursor(head + 1),
    })),
    { userEvent: 'input.type', scrollIntoView: true },
  )
  return true
})

/** Whatever the settings say. */
const neverSpellchecked = Prec.highest(EditorView.contentAttributes.of({ spellcheck: 'false' }))

/** Of files of kind `text`, which come with all sorts. */
const fileLanguage = new Compartment()

/** Colours a file of kind `text` by what its name says, once the grammar for that is loaded. */
export async function colorFile(view: EditorView, path: string): Promise<void> {
  const support = await grammarOfFile(path)
    ?.load()
    .catch(() => null)
  if (support) {
    view.dispatch({ effects: fileLanguage.reconfigure([support, neverSpellchecked]) })
  }
}

const languages: Record<TextKind, Extension[]> = {
  markdown: [
    dropUnusedCloser,
    markdownBrackets,
    // Raw HTML never reaches the preview, so completing its tags would only mislead.
    markdown({
      base: markdownLanguage,
      extensions: formulaSyntax,
      codeLanguages: grammarFor,
      completeHTMLTags: false,
    }),
  ],
  mermaid: [neverSpellchecked],
  plantuml: [neverSpellchecked],
  svg: [xml(), neverSpellchecked],
  rtf: [rtfSyntax, neverSpellchecked],
  text: [fileLanguage.of([])],
}

/** Everything the editor needs except the Yjs binding (added per document). */
export function editorExtensions(kind: TextKind, settings: Settings): Extension[] {
  return [
    settingsCompartment.of(settingsExtensions(settings)),
    foldGutter(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    highlightSpecialChars(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    rectangularSelection(),
    crosshairCursor(),
    indentOnInput(),
    bracketMatching(),
    // Before closeBrackets, which would take the space it handles.
    languages[kind],
    closeBrackets(),
    autocompletion(),
    highlightSelectionMatches(),
    search({ top: true }),
    syntaxHighlighting(editorHighlight),
    editorTheme,
    keymap.of([
      { key: 'Mod-g', run: gotoLine },
      { key: 'Mod-h', run: openReplacePanel },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...foldKeymap,
      indentWithTab,
    ]),
  ]
}
