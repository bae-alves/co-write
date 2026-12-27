# co-write — editor feature completeness + renderers (Phases 10–16)

## Context

v1 and Phases 6–9 cover collaboration, accounts and self-hosting. The editor itself is still bare.
`kit/codemirror.ts` gives you CodeMirror with search and nothing else, and the preview drops every link
click and can't show a local image. The goal is a Markdown editor that does what you'd expect from
a normal text editor, plus four renderers you asked for: **vector (SVG), raster, PlantUML,
Mermaid**. Everything still has to work offline, keep the sandbox and CSP model, and follow the
MVI + Repository rules (`features/README.md`, `eslint.config.js`).

Your answers: images embed **and** open as files (SVG = editable XML + live preview, raster =
zoom/pan viewer); **Ctrl+B = bold**, files toggle moves to **Ctrl+Shift+B**; **no tabs** (quick
open, recents and back/forward instead); extras **all in**: KaTeX math, export/print, paste/drop
images, command palette.

## Audit: what's missing today

| Area            | Today (file)                           | Gap                                                                                                                                                                                                  |
| --------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Multi-cursor    | `kit/codemirror.ts`                    | `EditorState.allowMultipleSelections` is never set (CM default `false`), so Ctrl+D, Ctrl+Alt+↑/↓ and Alt-drag collapse to one cursor                                                                 |
| Spellcheck      | `main/index.ts` `spellcheck: true`     | CodeMirror writes `spellcheck="false"` on its content, so the editor gets no checking. Electron also fetches Hunspell dictionaries from a Google CDN by default, which breaks "loads nothing remote" |
| Context menu    | none                                   | Right-click does nothing: no cut/copy/paste, no spelling suggestions                                                                                                                                 |
| Editing aids    | —                                      | No folding, auto-close of brackets/markup, autocompletion or special-char display                                                                                                                    |
| Formatting      | —                                      | No bold/italic/link/heading/list/table commands, no Format menu; Ctrl+B is taken                                                                                                                     |
| Discoverability | `main/menu.ts`                         | Find/Replace/Go to Line aren't in the menus (go to line is hidden on Ctrl+Alt+G)                                                                                                                     |
| Settings        | —                                      | Font size, tab size, wrap, line numbers, spellcheck are all fixed                                                                                                                                    |
| Status bar      | `app/StatusBar.tsx`                    | No Ln/Col, selection, word count or language; window title is always "co-write"                                                                                                                      |
| File commands   | File menu                              | Only Open Folder/New/Save. No Open File, Save As, Revert, Close File, Rename, Reveal, Copy Path, Open Recent                                                                                         |
| Navigation      | —                                      | No quick open, find in files, outline or back/forward                                                                                                                                                |
| File kinds      | `main/project.ts` `isMarkdownFile`     | Only Markdown is listed, read and written                                                                                                                                                            |
| Links           | `preview/view.tsx` `swallowLinkClicks` | Every link click is swallowed: external, relative `.md` and `#anchor`                                                                                                                                |
| Images          | `main/csp.ts` `img-src 'self' data:`   | The renderer can't read files, so `![](img.png)` breaks; remote images fail silently                                                                                                                 |
| Preview         | `kit/markdown.ts`                      | No code highlighting, math, front matter (it renders as `<hr>` + text) or heading ids; scroll sync is one-way; task boxes don't respond                                                              |
| Renderers       | —                                      | No Mermaid, PlantUML or SVG                                                                                                                                                                          |
| Output          | —                                      | No export or print                                                                                                                                                                                   |

## Decisions

| Topic                     | Decision                                                                                                                                                                                                                                                                                                                             | Why                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| PlantUML engine           | **`@plantuml/core`** (official TeaVM JS build, MIT since 1.2026.6, now 1.2026.9, ~7 MB), lazy-loaded in the renderer, `renderToString(lines, ok, err)`; `viz-global.js` loaded once as a classic script from the app bundle                                                                                                          | Offline, no Java/Graphviz, no new IPC or child process, works without a server          |
| Mermaid                   | `mermaid` 12, lazy `import()`, `securityLevel: 'strict'`, `theme: 'base'` + WolfRose `themeVariables`, system font stack                                                                                                                                                                                                             | Standard; client-side; isolated in a lazy chunk                                         |
| Putting SVG on screen     | **Every SVG (Mermaid, PlantUML, ```svg fences, `.svg` files) goes into `<img src="data:image/svg+xml…">`**                                                                                                                                                                                                                           | `<img>` SVG runs no script and loads nothing external; keeps the "never innerHTML" rule |
| Local images              | IPC `readAsset(path)` → bytes → `blob:` URL cache; CSP `img-src` adds `blob:`                                                                                                                                                                                                                                                        | Reuses the sender check and `rootFor`/`resolveInsideRoot` confinement                   |
| File mode + images        | Read-only `readAsset` for images under the file's folder is allowed in file mode (no listing, no writes)                                                                                                                                                                                                                             | A double-clicked `notes.md` should show its images; deliberate, tested exception        |
| Remote images             | Placeholder card by default (alt, host, "Open in browser"). A Settings toggle "Load remote images" (off) adds `https:` to `img-src` and reloads windows                                                                                                                                                                              | Keeps the no-remote promise by default                                                  |
| Spellcheck dictionaries   | Ship `.bdic` files (from Electron's `hunspell_dictionaries.zip` for the pinned version) as extraResources, seed `<userData>/Dictionaries`, point the download URL at a dead local address so it fails closed. **Spike first**; if seeding doesn't stop downloads, spellcheck becomes opt-in with a "downloads once from Google" note | Fixes an existing leak; works offline out of the box                                    |
| Editor commands           | New `editor` feature: SourceView registers a small `EditorHandle`; menus, context menu, palette, outline and search all go through `editorIntents`                                                                                                                                                                                   | Fits MVI; intents can be tested with a fake handle                                      |
| Formatting logic          | Pure `(EditorState) => TransactionSpec \| null` in `kit/markdown-commands.ts` using `changeByRange`                                                                                                                                                                                                                                  | Multi-cursor aware; unit-testable without a DOM                                         |
| Settings storage          | `settings` feature, `repository.ts` on `localStorage` (zod-validated, falls back to defaults), synced across windows by the `storage` event. Main-side only where main must act: spellcheck languages, remote-images CSP                                                                                                             | Same pattern as `workbench/repository.ts`                                               |
| Command catalog           | `packages/shared/src/commands.ts`: one list of `{ id, label, menu, accelerator, registerAccelerator }`. `MenuCommandSchema` is derived from it; main builds menus from it; renderer `run: Record<MenuCommand, …>` stays exhaustive                                                                                                   | One source of truth for menus, context menu, palette and README                         |
| Preview code highlighting | Lezer via `@codemirror/language-data` + `classHighlighter` → `tok-*` classes styled with the existing syntax tokens; re-render once a grammar finishes loading                                                                                                                                                                       | Same colours as the editor, no new highlighter                                          |
| Async blocks              | A rehype plugin that runs **after** `rehype-sanitize` rewrites fences/images into `cw-block` / `cw-image` elements, which `toJsxRuntime({ components })` maps to `DiagramView` / `ImageView`                                                                                                                                         | Only trusted code creates them; raw HTML in the source is still dropped                 |
| Engines' home             | `features/diagrams/repository.ts` (DOM measuring, script injection)                                                                                                                                                                                                                                                                  | Repository = outside world; intents get fakes in tests                                  |
| Sidebar                   | Files column gets a view switcher: **Files** (folder + shared, as today) / **Search** / **Outline**                                                                                                                                                                                                                                  | Three-column layout stays as it is                                                      |
| Find in files             | IPC `searchProject` runs in a `worker_threads` worker in main (2 s budget, killed on timeout, match caps); the open document is searched from its live text                                                                                                                                                                          | A bad regex can't hang the app; drafts are included                                     |
| File-tree context menu    | Native: IPC `showFileMenu(path)`; main does Reveal/Copy itself and returns `'open'│'rename'│'trash'│null`                                                                                                                                                                                                                            | Matches the native editor menu; clipboard stays in main                                 |
| Front matter              | `remark-frontmatter`, shown as a compact muted key/value table (raw YAML block if it isn't flat)                                                                                                                                                                                                                                     | Correct by default                                                                      |
| Auto-save                 | Setting `off` (default) / `delay` (1 s idle) / `blur`                                                                                                                                                                                                                                                                                | No surprise writes; drafts already protect edits                                        |
| Export                    | One standalone HTML (data: assets, CSP meta, no scripts). Main writes it, or loads it in a hidden JS-disabled window for `printToPDF`/`print`. HTML keeps WolfRose Dark; PDF/print use a light print stylesheet; math exported as MathML only                                                                                        | One code path; nothing in exported content can run                                      |
| Shortcuts                 | Ctrl+G = Go to Line (find next stays F3); Ctrl+W = Close File (closes the window when nothing is open), Ctrl+Shift+W = Close Window; Back/Forward = Ctrl+Alt+- / Ctrl+Shift+- + mouse buttons                                                                                                                                        | VS Code conventions the app already follows                                             |

### Shortcuts after Phase 16

| Action                        | Key                  | Action                | Key                           |
| ----------------------------- | -------------------- | --------------------- | ----------------------------- |
| Bold / Italic                 | Ctrl+B / Ctrl+I      | Toggle Files          | **Ctrl+Shift+B** (was Ctrl+B) |
| Strikethrough                 | Ctrl+Shift+X         | Search / Outline view | Ctrl+Shift+F / Ctrl+Shift+O   |
| Inline code                   | Ctrl+E               | Quick open            | Ctrl+P                        |
| Link                          | Ctrl+K               | Command palette       | Ctrl+Shift+P                  |
| Heading 1–6 / paragraph       | Ctrl+1…6 / Ctrl+0    | Settings              | Ctrl+,                        |
| Bullet / numbered / task list | Ctrl+Shift+8 / 7 / 9 | Save As               | Ctrl+Shift+S                  |
| Quote                         | Ctrl+Shift+.         | Go to Line            | Ctrl+G                        |
| Find / Replace                | Ctrl+F / Ctrl+H      | Word wrap             | Alt+Z                         |
| Fold / Unfold                 | Ctrl+Shift+[ / ]     | Toggle comment        | Ctrl+/                        |

The format keymap is `Prec.high`, so Ctrl+I wins over CodeMirror's `selectParentSyntax`. Format items in the
native menu use `registerAccelerator: false`, the same as Undo/Redo today.

## Phases

Each phase ships on its own (own branch/PR), updates README (features + shortcuts), `PLAN.md` (Status,
Decisions) and `features/README.md` (new features), and passes the checks under Verification.

**Execution order: 10 → 13 → 14 → 15 → 11 → 12 → 16.** This puts the renderers you asked for early,
and the dependencies still hold: everything needs P10's `editor`/`settings`/catalog; P14/P15 need P13's
async blocks; P12's outline reuses P13's headings; P16 inlines P14/P15 output.

**On approval:** (1) copy this plan to `/home/bae/dev/web/co-write/.claude/plan.md`; (2) add
`mcp__jev` to `permissions.allow` in `~/.claude/settings.json` so jev calls stop prompting.

### Phase 10 — Editor core, settings, menus (done)

- `packages/shared/src/commands.ts` (catalog) + `MenuCommandSchema` derived from it; `main/menu.ts`
  builds File / Edit / Format / View / Go / Window from it. Window menu items are explicit (Ctrl+W/Ctrl+Shift+W
  as decided) instead of `role: 'windowMenu'`.
- `kit/codemirror.ts`: `allowMultipleSelections`, `highlightSpecialChars`, `foldGutter` + `foldKeymap`,
  `closeBrackets` (+ `` ` `` `*` `_` through Markdown language data), `autocompletion` (sources come in P11),
  Ctrl+G `gotoLine`, Ctrl+H opens search with the replace field focused. `markdownEditorExtensions(settings)`
  returns Compartments for language, wrap, line numbers, tab size/indent unit, font size, spellcheck
  (`EditorView.contentAttributes`) and read-only (exists).
- `features/editor` (new, no repository): model `detached | attached { line, col, cursors, selected, words, chars }`;
  intent `attach(handle)/detach()`, `run(command)`, `revealLine(line, select?)`, `focus()`, stats debounced
  250 ms (`Intl.Segmenter` word count). `document/view.tsx` registers the handle and applies settings
  through the Compartments.
- `features/settings` (new): schema + defaults (font 14, tab 2, spaces, wrap on, line numbers on,
  spellcheck on, languages `['en-US']`, autoSave `off`, remote images off), localStorage repository,
  Settings dialog (`DialogKind 'settings'`, Ctrl+,).
- Spellcheck (`main/spellcheck.ts`): **spike first** (seed `<userData>/Dictionaries`, dead download URL,
  CDP network log shows no Google request). Then bundle a few `.bdic` (en-US, en-GB, pt-BR, es-ES, fr-FR,
  de-DE; final list during the spike) via `electron-builder.yml` extraResources. Add IPC
  `setSpellcheckLanguages(langs)`, checked against the bundled list.
- `main/context-menu.ts`: a pure `contextMenuTemplate(params)` → template: spelling suggestions
  (`replaceMisspelling`), Add to Dictionary, Cut/Copy/Paste/Select All (from `editFlags`), Format ▸ when
  `isEditable`, Open/Copy Link for `http(s)`/`mailto` only.
- Status bar `EditorStatusView`: `Ln 12, Col 4` (click → go to line), `3 cursors` / `42 selected`,
  `1,234 words · ~6 min`, language, `Spaces: 2`. Window title `● notes.md — folder — co-write`.
- Files toggle → Ctrl+Shift+B (`workbench/view.tsx` `COLUMNS`, menu, README).
- Tests: commands catalog (unique ids, enum = catalog), settings repository/intent (bad data → defaults,
  storage-event sync), editor intent with a fake handle, `contextMenuTemplate` cases, dictionary seeding
  (temp dir, no overwrite), workbench view test (new shortcut).

### Phase 11 — Markdown authoring (done)

- `kit/markdown-commands.ts`: toggle strong/emphasis/strike/inline code (unwraps when the syntax tree shows
  the selection already wrapped), insert link (selection becomes text, or the URL when the selection is a
  URL), insert image, set heading 0–6, toggle bullet/ordered (renumbers)/task list per line, toggle task
  done, toggle blockquote, code block (cursor on the info string), math block, insert table, **format table**
  (align pipes, keep `:---:` alignment, East-Asian width), horizontal rule.
- Keymap (`Prec.high`) + Format menu + context-menu Format ▸, all through `editorIntents.run`.
- `kit/markdown-completion.ts`: after `](` / `![](` → project paths relative to the open file (images
  only for `![]`); after `](#` and `](file.md#` → headings; fence info string → language names
  (+ `mermaid`, `plantuml`, `svg`, `math`). Confirm `pasteURLAsLink` is enabled in lang-markdown 6.5.
- Tests: `markdown-commands.test.ts` (single + multi-cursor, toggle on/off, empty selection, nested
  markup, table formatting), completion sources against a fake tree.

### Phase 12 — Files and navigation (done; touches real files: no overwrite, trash only)

- File menu: Open File… (picker → file mode in this window), Save As… (main dialog; the target must be a
  text kind inside the window's root; file mode moves to the new file), Revert File (`session.reload(disk)`),
  Close File (Ctrl+W).
- Rename/Move: IPC `renameFile(from, to)`. Folder mode, both inside root, same kind class.
  **No-overwrite** via `link` + `unlink` (atomic, fails if `to` exists). Moves the draft's doc-state file
  so unsaved edits follow; the open document re-opens at the new path at the same line. F2 in the tree.
- Native file menu: IPC `showFileMenu(path)` (Open, Rename…, Reveal in File Manager, Copy Path, Copy
  Relative Path, Move to Trash).
- Open Recent: main `recent.json` (10 folders, existence-checked), File ▸ Open Recent rebuilt on change,
  IPC `recentFolders()` → `{ id, name, path }` (display only) + `openRecent(id)`. The empty files column
  lists them too.
- Quick open (Ctrl+P): `DialogKind 'quick-open'`, `kit/fuzzy.ts` (subsequence scoring, bonuses for
  basename/segment starts) over project paths + shared doc titles, recently opened first.
- Back/Forward: history of `{ ref, line }` in `documentIntents`, restored with `editorIntents.revealLine`.
- Sidebar views: workbench model `sidebar: 'files' | 'search' | 'outline'` + switcher in the files column
  header. Showing a view also shows the column.
- `features/search` (new): model `idle | searching | results { files[{ path, matches[{ line, col, length, preview }] }], truncated } | failed`.
  Repository → IPC `searchProject({ text, regex, caseSensitive, wholeWord })`. `main/search.ts` +
  worker (electron-vite `?nodeWorker`): text kinds from `listTree`, 2 s budget then `terminate()`,
  2,000 matches / 200 per file. The open document's results come from its live text; stale responses
  are dropped by a counter. Clicking a match opens the file, reveals and selects it.
- Outline: the preview intent derives `headings [{ level, text, line, id }]` from the tree.
  OutlineView highlights the heading at the cursor; clicking reveals it. Works for shared docs.
- Auto-save from settings (`delay` 1 s / `blur`); never while `diskChanged` (the conflict is shown).
- Tests: ipc (rename no-overwrite, outside root, file-mode refusal, draft moved; recent; file menu
  actions), search worker (literal, regex, whole word, timeout kills, caps, skipped dirs), fuzzy,
  workbench sidebar, document intent (history, revert, save as), search intent (stale results).

### Phase 13 — Preview completeness (done)

- Links (`previewIntents.followLink(href)`, `kit/links.ts` resolver): `#id` → scroll to
  `user-content-id`; relative path to a listed file (+ `#frag`), resolved against the open file and
  refused past the root → open it; `http(s):`/`mailto:` → IPC `openExternal(url)` (main allows only
  these schemes); anything else is ignored. Ctrl+click in the source uses the same resolver (Link/URL node
  at the click position).
- Pipeline (`kit/markdown.ts`): `remark-frontmatter` → table, `rehype-slug` (sanitize's `user-content-`
  prefix kept), `remark-math` + `rehype-katex` **after** sanitize (`trust: false`, `maxSize`, `maxExpand`,
  `throwOnError: false`; `katex.min.css` + fonts bundled), `rehypeBlocks` after sanitize
  (`cw-block` for mermaid/plantuml/puml/svg fences, `cw-image` for images, task-line markers),
  Lezer code highlighting.
- Preview → source: double-click a block → `editorIntents.revealLine(data-line)`. Two-way scroll sync
  with a loop guard in the preview intent.
- Task checkboxes toggle `[ ]`/`[x]` through `editorIntents` (undoable; disabled for viewers).
- Remote images: placeholder card; "Load remote images" setting → IPC `setRemoteImages(bool)` (main
  stores it, `buildCsp` adds `https:` to `img-src`, windows reload as with `setServer`).
- Tests: `markdown.test.ts` (front matter, slugs, KaTeX, raw `<cw-block>` in the source dropped, `cw-block`
  only from fences), link resolver (anchors, relative, `..` escape, schemes), preview intent (re-render on
  grammar load, scroll loop guard), ipc `openExternal` allow-list, csp (`https:` only when enabled).

### Phase 14 — Vector and raster images (done)

- `packages/shared/src/files.ts`: `fileKind(path)` → `markdown` (.md .markdown .mdown .mkd) │ `svg` │
  `mermaid` (.mmd .mermaid) │ `plantuml` (.puml .plantuml .pu .iuml) │ `raster` (.png .jpg .jpeg .gif .webp
  .avif .bmp .ico) │ null; `isTextKind`. `main/project.ts` uses it in place of `isMarkdownFile` (listing,
  watching, launch target; writes and creates only for text kinds; trash for listed kinds).
  `normalizeNewFileName` still defaults to `.md` but accepts other text kinds.
- IPC `readAsset(path)` → `Uint8Array` (svg/raster, ≤ 20 MB, confined; file-mode image exception) and
  `writeAsset(path, bytes)` (svg/raster, folder mode only, `wx`, ≤ 20 MB, creates folders).
- `features/assets` (new): `blob:` URL cache keyed by path, revoked and refetched on project file
  changes (the watcher now reports images), LRU cap. CSP `img-src` + `blob:`.
- Embedded: `cw-image` → `ImageView` (resolved relative to the file, lazy loading, click opens the image
  file). Shared docs show "Images in shared documents aren't stored on the server yet". ```svg fences →
  `<img>` data URL (2 MB cap).
- Opening image files: `LocalDocument.kind`. **SVG** opens like Markdown (Y.Text, drafts, save) with
  `@codemirror/lang-xml` through the language Compartment; the preview is the live SVG (debounced) in the
  viewer. **Raster** gets a new document state `image` (no Y.Doc): the source column shows type,
  dimensions and size, the preview shows the viewer.
- ImageViewer: fit / 100% / zoom (Ctrl+wheel, +/−, 0), drag to pan, checkerboard behind transparency,
  `image-rendering: pixelated` above 400%, zoom shown in the status bar.
- Paste/drop images (local Markdown, folder mode): `writeAsset('<doc folder>/assets/<name>-<YYYYMMDD-HHmmss>.<ext>')`,
  then insert `![](assets/…)` at the cursor/drop point. Shared docs and file mode show a message instead.
- Tests: `fileKind`, project listing/writes by kind, ipc `readAsset`/`writeAsset` (kinds, size,
  confinement, file-mode exception, no overwrite, folder-mode only), assets intent (cache, revoke on
  change), document intent (svg/raster states), markdown (svg fence → `<img>` data URL; `<script>` inside it
  never becomes an element), viewer zoom math.

### Phase 15 — Mermaid and PlantUML (done)

- `features/diagrams` (new):
  - **repository** `render(kind, source, theme)` → `{ svg, width, height }`: Mermaid via lazy `import('mermaid')`
    (settings above). PlantUML via `@plantuml/core` `renderToString`, with `viz-global.js` injected once from
    a Vite `?url` asset (`script-src 'self'` allows it); dark mode if `renderToString` accepts `{ dark: true }`,
    otherwise a light card.
  - **intent** `request(kind, source)`: key = kind + hash, serial queue newest-first, debounced while typing,
    last good render kept per block (no flicker), LRU 200, errors keep the message (line number for PlantUML).
  - **model** `ready { results }` ⟲.
  - **view** `DiagramView` → `<img>` data URL sized to the viewBox, click → ImageViewer, error card under the
    last good render.
- `.mmd/.mermaid` and `.puml/.plantuml/.pu/.iuml` open as text kinds (plain-text editor language); the
  preview is the diagram in the viewer.
- Check that both engines are lazy chunks in `pnpm build`, and record the AppImage size before/after in the PR.
- Tests: diagrams intent with a fake repository (cache hit, debounce, last-good on error, newest first,
  LRU), markdown (fences → `cw-block` kinds). Real engines are checked in the running app (jsdom has no SVG
  layout). A Node smoke test for `renderToString` if it runs outside a browser.

### Phase 16 — Export, print, command palette (done)

- `features/export` (new): standalone HTML from the current preview tree. Waits for pending diagrams,
  inlines images as data: URLs, renders math as MathML only, inlines CSS (prose + `tok-*`), adds the CSP meta
  `default-src 'none'; img-src data:; style-src 'unsafe-inline'`. HTML keeps the dark theme; PDF/print use a
  light print stylesheet with diagrams re-rendered in light mode.
- IPC `exportDocument(format: 'html' | 'pdf' | 'print', html, suggestedName)`: size cap 50 MB; main
  shows a save dialog and writes the file, or loads it in a hidden window (`javascript: false`, `sandbox`, own
  partition, no preload, navigation denied) for `printToPDF({ printBackground: true })` / `print()`.
- Command palette (Ctrl+Shift+P): catalog labels + shortcuts, `kit/fuzzy.ts`, runs
  `commandIntents.dispatch`; commands that don't apply are greyed out.
- Tests: export builder (CSP meta, no `<script>`, only data: URLs, MathML present), ipc export (format,
  size, pure hidden-window options), palette filtering.

## Critical files

- Shared: `packages/shared/src/{commands,files,ipc,channels}.ts`
- Main: `apps/desktop/src/main/{menu,ipc,project,csp,index}.ts`, new `context-menu.ts`, `spellcheck.ts`,
  `search.ts` (+ worker), `export.ts`, `recent.ts`; `apps/desktop/src/preload/index.ts`; `electron-builder.yml`
- Renderer kit: `kit/{codemirror,markdown}.ts`, new `kit/{markdown-commands,markdown-completion,fuzzy,links}.ts`
- Features: changed `document`, `preview`, `project`, `workbench`, `commands`; new `editor`, `settings`,
  `search`, `assets`, `diagrams`, `export`; `app/{App,StatusBar,Toolbar,dialogs}.tsx`, `styles.css`
- Reused: `createDfaModel` (`kit/dfa.ts`), `resolveInsideRoot`/`toProjectPath` (`main/paths.ts`),
  `handle()` + `rootFor()` (`main/ipc.ts`), `Dialog`/`Field` (`components/ui/dialog.tsx`), `ListRow`/
  `SectionHeader`/`IconButton` (`components/ui/section.tsx`), `deps.openExternal`/`trashItem`, `blockLines`.

New dependencies (desktop): `@codemirror/autocomplete`, `@codemirror/lang-xml` (both already in the pnpm
store via language-data), `remark-frontmatter`, `rehype-slug`, `remark-math`, `rehype-katex`, `katex`,
`mermaid`, `@plantuml/core`.

## Verification

- Every phase: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`. The server is untouched
  (`pnpm server:test` as a sanity run).
- Run the real app (headless CDP setup from the local test-environment notes: hide hook,
  `--password-store=basic`, temp `XDG_CONFIG_HOME`/`XDG_DATA_HOME`, `--remote-debugging-port`, ports
  other than 8080) and walk through each phase's features, with `capturePage` screenshots.
- **Offline check** (P10, P13–P16): CDP `Network.enable` while opening a document with diagrams, math,
  local and remote images and spellcheck. Expect only `app://`/dev server, `data:`, `blob:` and the chosen
  co-write server.
- Completion gate per phase: `jev-gate --request … --claim … --tests <log>`, split by area to stay
  under 16 files / ~140k chars per run.
- `pnpm package` after P15 and P16; note the AppImage size.

## Out of scope (Later)

Replace across files, tabs, drawing/paint tools, server-side image storage for shared documents, a light
app theme, syntax highlighting for Mermaid/PlantUML source.
