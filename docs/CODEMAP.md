# Code map

How to find code in co-write without broad searches. It covers only what file names don't tell you.
Architecture and the reasons behind it are in `PLAN.md`. The per-feature rules are in
`apps/desktop/src/renderer/src/features/README.md`.

## Stack and commands

- **Desktop:** Electron 44, electron-vite, React 19, CodeMirror 6, Yjs + y-websocket, Zustand,
  Tailwind 4, shadcn/ui, zod. Tests use Vitest + jsdom.
- **Shared:** `@co-write/shared` is a TS-only workspace package (zod schemas and types, no build
  step: `exports` point at `src/*.ts`).
- **Server:** Kotlin on JDK 21, Ktor (Netty), plain JDBC + HikariCP, PostgreSQL 16, kotlinx.serialization,
  logback. Tests use `kotlin.test` + `ktor-server-test-host`. Versions are in `apps/server/gradle/libs.versions.toml`.
- **Tooling:** pnpm 10 workspaces (`apps/desktop`, `packages/shared`) and Node 22+. The server is _not_ a
  pnpm package; it builds with its own Gradle wrapper.

| Task                           | Command (from repo root unless noted)                                                                                                                                      |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Everything CI checks (TS)      | `pnpm lint && pnpm typecheck && pnpm test && pnpm build`                                                                                                                   |
| Run the app                    | `docker compose up -d postgres`, then `pnpm server:run` and `pnpm dev`                                                                                                     |
| Server tests                   | `pnpm server:test` (JDBC tests skip unless `TEST_DATABASE_URL` is set)                                                                                                     |
| One desktop test file          | in `apps/desktop`: `pnpm exec vitest run src/main/paths.test.ts`                                                                                                           |
| One shared test file           | in `packages/shared`: `pnpm exec vitest run src/ipc.test.ts`                                                                                                               |
| One server test class          | in `apps/server`: `./gradlew test --tests 'dev.cowrite.server.kit.YUpdateTest'`                                                                                            |
| Server JDBC tests              | in `apps/server`: `TZ=UTC TEST_DATABASE_URL=jdbc:postgresql://localhost:5432/cowrite_test ./gradlew test`                                                                  |
| Coverage floors, as in CI      | `CI=1 pnpm test`; in `apps/server`, with the database: `./gradlew jacocoTestCoverageVerification`                                                                          |
| End-to-end (real Yjs ⇄ server) | `CO_WRITE_E2E_SERVER=http://localhost:8080 pnpm test:e2e` (`apps/desktop/vitest.e2e.config.ts`)                                                                            |
| Spelling dictionaries          | in `apps/desktop`: `pnpm dictionaries` (once; `pnpm dev` and `pnpm package` run it)                                                                                        |
| Package                        | `pnpm package` (AppImage + .deb into `apps/desktop/dist`); `docker build -t co-write-server apps/server`                                                                   |
| Install test                   | `apps/desktop/scripts/test-install.sh deb\|appimage\|source`, as root on a throwaway Debian or Ubuntu; `ci.yml` runs it on five systems, `release.yml` before it publishes |

## Directory → responsibility

| Path                                              | Owns                                                                                                                                          |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/desktop/src/main/`                          | Privileged Electron process: window, `app://` protocol, CSP, filesystem, search, keys, IPC, menus                                             |
| `apps/desktop/src/preload/index.ts`               | The only bridge: exposes `window.api` (typed `CoWriteApi`) via `contextBridge`                                                                |
| `apps/desktop/src/renderer/src/app/`              | Shell components: `App`, `Toolbar`, `StatusBar`, all dialogs in `dialogs.tsx`                                                                 |
| `apps/desktop/src/renderer/src/features/`         | One dir per feature, MVI files `model/view/intent/repository` (see its README)                                                                |
| `apps/desktop/src/renderer/src/kit/`              | Pure helpers: `createDfaModel` (dfa.ts), CodeMirror setup, `renderMarkdown`, Markdown commands and completion                                 |
| `apps/desktop/src/renderer/src/server/`           | Shared HTTP plumbing for feature repositories (`apiRequest`, `desktopApi`, `ApiError`)                                                        |
| `apps/desktop/e2e/`                               | Every equivalence class of the server's inputs, against real instances (`README.md`, `classes.json`, CI: `run.mjs`)                           |
| `packages/shared/src/`                            | Contracts: `ipc.ts` (IPC zod schemas, `CoWriteApi`), `channels.ts` (`IpcChannel`), `commands.ts` (menu commands), `api.ts` (HTTP/WS DTOs)     |
| `apps/server/src/main/kotlin/dev/cowrite/server/` | `Main.kt` composition root, `Application.kt` Ktor module, `AppConfig.kt` env                                                                  |
| `…/server/features/<name>/`                       | `<Name>Route/Intent/Model/Repository.kt` per feature: auth, oauth, documents, collab, health, instance                                        |
| `…/server/kit/`                                   | Crypto and Yjs binary codecs: `Ed25519`, `Secrets`, `YProtocol`, `YUpdate`                                                                    |
| `…/server/db/`                                    | `SchemaRepository` (migrations) and JDBC helpers (`db`, `transaction`, `deleteExpired`)                                                       |
| `apps/server/src/main/resources/db/`              | SQL migrations `V<n>__*.sql`                                                                                                                  |
| `deploy/`                                         | Production compose file + `.env.example`. `apps/server/instance.mjs` makes a throwaway one of it, for e2e, load (`k6/`) and attacks (`zap/`)  |
| `.github/workflows/`                              | `ci.yml` (lint/typecheck/test/build, packages and their installation, server tests on PG, e2e, ZAP, k6 smoke test), `release.yml` (`v*` tags) |

## Entry points and main flows

**Desktop boot:** `main/index.ts` `app.whenReady()` registers `protocol.handle(APP_SCHEME)` and `registerIpc(...)`, then `createWindow()`;
`preload/index.ts` exposes the `api: CoWriteApi` object; `renderer/src/main.tsx` renders `App` (`app/App.tsx`).

**Renderer action → disk (local file)**

1. `features/<f>/view.tsx` calls `<f>Intents.someAction()` (module singletons, e.g. `projectIntents`).
2. `features/<f>/intent.ts` (built by `create<F>Intents(deps)`) calls its repository.
3. `features/<f>/repository.ts` calls `desktopApi()` (= `window.api`) from `server/repository.ts`.
4. `preload/index.ts` runs `invoke(IpcChannel.x, …)`, with channel names in `packages/shared/src/channels.ts`.
5. `main/ipc.ts`: `registerIpc` runs `handle(channel, zodSchema, fn)`, which checks `isTrustedSender` and parses args.
6. `main/project.ts` (`readProjectFile`, `saveProjectFile`, …), confined by `main/paths.ts` `resolveInsideRoot`.

**Native menu → renderer:** the catalog `packages/shared/src/commands.ts` feeds `main/menu.ts` `menuTemplate`; a click runs
`webContents.send(IpcChannel.menuCommand)`, then `features/commands/repository.ts` `onMenuCommand`, then `commandIntents`, which
calls other features' intents. A new command needs a catalog entry, a line in `commandIntents`' `run` (the compiler insists), and one in `applies` if it doesn't always do something. Formats: `format` entries → `kit/format-commands.ts` → `kit/markdown-*.ts`, pure `(state) => edit`.

**Tabs:** `features/document/intent.ts` has an `Entry` (session, state, timers, place) per tab; `useDocument` is the shown one, `useTabs` all of them.
`document/view.tsx` keeps an `Editor` per tab. **Anything → shown editor:** `editorIntents`, then the `EditorHandle` it attaches (`kit/editor-handle.ts`).

**Text → preview:** `previewIntents.textChanged` → `kit/markdown.ts` `renderMarkdown` (remark, sanitize, then our own markup:
source lines, tasks, math, code) → `preview/view.tsx`. Clicks go to `linkIntents` or `previewIntents.toggleTask`. Scrolling: the
column last touched is the `leader`; `kit/scroll-map.ts` and `kit/source-scroll.ts` match lines to positions.

**Going somewhere:** `projectIntents.openFile(path, place?)`, `linkIntents`, `documentIntents.back/forward/goTo`. The place left goes into
`kit/history.ts`; the one to show is fetched by the editor when it opens (`takePlace`). **Find in files:** `features/search` → `searchProject` → `main/search.ts` `runSearch` → `main/search-worker.ts` (bundled with `?nodeWorker`).

**Images and diagrams:** `fileKind` in `packages/shared/src/files.ts` says what a file is. `features/assets` loads them (`readAsset` → `blob:`)
and stores added ones (`kit/image-input.ts` → `assetIntents.add` → `writeAsset`); `features/viewer` zooms the one that is open. PDFs: `features/pdf`. RTF: `kit/rtf.ts` → a tree as of Markdown. Shared files: `meta.file` in the `Y.Doc`.
Code blocks → `kit/diagrams.ts` `<cw-diagram>` → `DiagramView` → `diagramIntents.request` (queue, cache) → `diagrams/repository.ts` (engines).

**Theme:** the settings hold its id and the added ones; `ThemeStyle` (`settings/view.tsx`) writes its colors as CSS variables (`COLOR_TOKENS`), `styles/tokens.css` names
Tailwind's after them. Diagrams are images, so they are drawn once per theme. Theme files are untrusted: only hex colors, written anew by `kit/color.ts` `rewrite`, get into a stylesheet.

**Export:** `exportIntents.start(format)` → `previewIntents.page` + `diagramIntents.draw` + `assetIntents.embed` → `kit/export-page.ts` (HTML, `styles/export.css`) →
`exportDocument` → `main/export.ts` (a file, or a hidden window for PDF and print).

**Renderer → server HTTP:** feature `repository.ts`, then `apiRequest(path, {token})` in
`renderer/src/server/repository.ts`, then a Ktor route `features/<f>/<F>Route.kt`, then `<F>Intents`, then `Jdbc<F>Repository`.

**Collaboration (WebSocket)**

1. `features/document/repository.ts` creates the `Y.Doc` + `WebsocketProvider`; `ticketSocket` POSTs `/api/ws-ticket`.
2. `…/server/features/collab/CollabRoute.kt` `collabRoutes`: `webSocket("/ws/docs/{id}")` → `AuthIntents.redeemTicket`
   → `DocumentsIntents.access` → `CollabIntents.join` / `receive` / `leave`.
3. `CollabIntents` relays frames (decoded by `kit/YProtocol`), stores them via `JdbcCollabRepository` (edits that
   wait together share a commit), and after `compactAfter` updates asks a client for a snapshot, accepted only if `YUpdate.covers` holds.

**Server boot:** `Main.kt` `main()` builds `AppConfig.fromEnv()`, Hikari, a background migration thread
(`SchemaRepository.migrate`), all `*Intents` into `Dependencies`, then `Application.module(config, dependencies)`
installs plugins and the `routing { … }` block that registers every `*Routes` function.

## Where to look

| Concern            | Desktop                                                                                            | Server                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Routing            | No router; `workbench` model holds visible columns + open dialog                                   | `Application.module` `routing {}`; paths in each `*Routes` fn (`/api/docs`, `/api/auth`, `/ws/docs/{id}`)            |
| Auth               | `features/account/*`; keys in `main/keys.ts` (`signLogin`); OAuth loopback `main/oauth.ts`         | `call.requireUser(auth)` (→ `AuthIntents.authenticate`) in `AuthRoute.kt`; `startSession`; OAuth in `features/oauth` |
| DB / persistence   | Local Y.Doc state: `main/storage.ts` `docStateFile`; credentials `storeCredentials` (safeStorage)  | `Jdbc*Repository` classes; helpers `DataSource.db`, `Connection.transaction` in `db/JdbcRepository.kt`               |
| Migrations         | —                                                                                                  | `resources/db/V*.sql` + list `SchemaRepository.MIGRATIONS`                                                           |
| Config             | Server URL chosen at runtime: `IpcChannel.setServer`, `server/repository.ts` `loadServer`          | `AppConfig.fromEnv`; documented in `apps/server/.env.example`                                                        |
| Errors             | `ApiError` thrown by `apiRequest` (server `{error}` body → message)                                | No StatusPages: routes respond `ErrorResponse(...)` explicitly; sealed `*Result` types in `*Model.kt`                |
| Settings           | `kit/settings.ts` (schema, defaults), `features/settings/*`; editor ones via `applyEditorSettings` | —                                                                                                                    |
| Themes             | `themes/*.json`, `kit/vscode-theme.ts`, `kit/themes.ts`; those of VS Code: `main/vscode-themes.ts` | —                                                                                                                    |
| Spelling           | `main/spellcheck.ts`, dictionaries in `resources/dictionaries` (git-ignored, fetched)              | —                                                                                                                    |
| Remote images      | Setting → `IpcChannel.setRemoteImages` → `buildCsp`; `Picture` in `preview/view.tsx`               | —                                                                                                                    |
| Logging            | none (no logger module)                                                                            | `logback.xml`; the only logger is in `Main.kt`                                                                       |
| Jobs / background  | `main/project.ts` `watchProject` → `main/watch.ts`                                                 | Migration thread in `main()`; compaction in `CollabIntents` (`compactAfter`); expired rows via `deleteExpired`       |
| Security boundary  | `main/csp.ts` `buildCsp`, `main/protocol.ts` `resolveAppAsset`, `ipc.ts` `isTrustedSender`         | CORS + `RateLimits` (`SIGN_IN`, `TICKETS`, from `RATE_LIMIT`) + `clientIp` in `Application.kt`                       |
| Architecture rules | `eslint.config.js` (per-role `files:` blocks)                                                      | `src/test/.../ArchitectureTest.kt`                                                                                   |

## Conventions that make grep precise

- **Same four roles on both ends.** Desktop: `features/<f>/{model.ts,view.tsx,intent.ts,repository.ts}`.
  Server: `features/<f>/<F>{Model,Route,Intent,Repository}.kt`. Some files are missing on purpose:
  `preview` has no repository, `commands` no model, `outline` only a view, `instance` only a Route.
- Intents: factory `create<F>Intents(deps)` plus an exported singleton `<f>Intents`
  (`grep -rn "export const \w*Intents ="`). On the server, intents are classes `<F>Intents`.
- Repositories: a `<F>Repository` interface plus its implementation (`Jdbc<F>Repository` / `Http…` on the server).
  Only `*Repository.kt` / `repository.ts` may touch network, DB, storage or `window.api`; lint and tests enforce it.
- Ktor route registration functions are `Route.<f>Routes(...)`; DTOs are `@Serializable data class *Request` / `*Response`
  inside the same `*Route.kt`.
- Tests sit next to their source on the desktop (`foo.ts` + `foo.test.ts`). On the server they mirror the package under
  `src/test/kotlin/...`, but route tests are named `*RoutesTest` (plural), not `*RouteTest`.
- IPC channel names are `'<area>:<verb>'` strings in `IpcChannel`; grep the key (`IpcChannel.saveFile`), not the string.
- `@/` in renderer imports = `apps/desktop/src/renderer/src`. `@co-write/shared` = `packages/shared/src/index.ts`.

## Traps

- **No colors in code:** a component uses a token (`bg-surface`, `var(--syntax-string)`), never a hex value; `styles.test.ts` fails otherwise. A new token
  goes into `COLOR_TOKENS`, gets its value in `convert`, and one for paper in `styles/export.css` if the preview uses it.
- **A new install or not:** `main/storage.ts` `usedBefore` looks for what earlier starts left behind, so it has to run before the app is `ready`: Chromium makes one of those (`Dictionaries`) with the first session.
- **Build output, ignored:** `apps/desktop/out/` (electron-vite, and what `package.json` `main` points at),
  `apps/desktop/dist/` (packages), `apps/server/build/`, `.gradle/`, `.kotlin/`. Never edit or grep them.
- **Hand-mirrored contracts, no codegen.** `packages/shared/src/api.ts` DTOs mirror the Kotlin `*Request`/`*Response`
  classes; `CollabCloseCode` exists in both `api.ts` and `CollabModel.kt`; `TRASH_DAYS` in both `api.ts` and
  `DocumentsIntents`. Change one, change the other: `packages/shared/contract.json` is what they have in common, and
  `ContractTest` (server) and `contract.test.ts` (shared) fail when one of them differs from it.
- **Migrations are listed by hand:** a new `V<n>__*.sql` does nothing until added to `SchemaRepository.MIGRATIONS`.
- **Two compose files:** root `docker-compose.yml` is the dev PostgreSQL only; `deploy/docker-compose.yml` is production.
  Its settings are `deploy/.env.example`, copied to an ignored `.env`; `apps/server/.env.example` is the dev reference.
- **Two Nodes:** Vitest runs on yours, the app on Electron's. Test `main/` on that one with `ELECTRON_RUN_AS_NODE=1 pnpm exec electron node_modules/vitest/vitest.mjs run <file>`.
- **Generated, don't hand-edit:** `apps/server/src/test/resources/*-fixtures.json` come from the sibling
  `generate-*-fixtures.mjs` scripts. `renderer/src/components/ui/*` are shadcn components (`components.json`).
- **ESLint ignores `apps/server/**`**; `./gradlew test` is the only server check.
- **Plans:** `PLAN.md` is architecture + done phases. The detailed plan of Phases 10–16 is in the history: `git log -- .claude/plan.md`.
