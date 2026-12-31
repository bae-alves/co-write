# co-write

Collaborative Markdown editor: Electron desktop app (`apps/desktop`), Ktor relay server (`apps/server`),
shared TS contracts (`packages/shared`). Linux only.

- Code map (where things live, flows, traps): [docs/CODEMAP.md](docs/CODEMAP.md). Read it before searching.
- Architecture and decisions: `PLAN.md`. Each app has its own `CLAUDE.md` with its specific rules.
- Check before calling a change done: `pnpm lint && pnpm typecheck && pnpm test` (TS) and
  `cd apps/server && ./gradlew test` (server). `pnpm lint` includes `prettier --check .`, so Markdown counts too.
- Both ends follow MVI + Repository: only repositories touch the outside world. Lint (desktop) and
  `ArchitectureTest` (server) enforce it, so fix the design rather than the rule.
- HTTP/WS contracts are mirrored by hand between `packages/shared/src/api.ts` and the Kotlin `*Route.kt` DTOs.
  Change both sides together: `packages/shared/contract.json` holds them to it (`ContractTest` says how to update it).
- Strict TDD
- Never edit build output (`apps/desktop/out`, `dist`, `apps/server/build`) or generated test fixtures.
- Commit subjects: a plain imperative sentence, no prefixes (see `git log`).
