# apps/server

Ktor relay: auth, document roles, WebSocket rooms, PostgreSQL. It never parses Markdown or merges CRDT state.

- Per feature in `src/main/kotlin/dev/cowrite/server/features/<f>/`: `<F>Model.kt` (pure, sealed results),
  `<F>Route.kt` (parse → intent → respond, holds the `@Serializable` DTOs), `<F>Intent.kt` (no Ktor imports),
  `<F>Repository.kt` (interface + `Jdbc…`/`Http…` impl, the only place for JDBC/HTTP clients).
  `ArchitectureTest` fails the build otherwise.
- Wiring: build concrete repositories only in `Main.kt` `main()`, add to `Dependencies`, register routes in
  `Application.module`. Tests build their own `Dependencies` with fakes from `src/test/.../Fakes.kt`.
- Use the `server-feature` skill for new endpoints and migrations. A migration must be listed in `SchemaRepository.MIGRATIONS`.
- `AUTH=none` must make no outbound connections; OAuth is the only outbound traffic, and only in `accounts` mode.
- Tests: `./gradlew test`, or `./gradlew test --tests '<fqcn>'` for one class. `JdbcRepositoriesTest` skips unless
  `TEST_DATABASE_URL` is set. Run it with `TZ=UTC` if the host timezone is an alias PostgreSQL rejects.
- `YjsFuzzTest` breaks the bytes of real Yjs sessions, the same way every time. After changing `kit/Y*.kt`, look further with
  another `FUZZ_SEED`, more `FUZZ_RUNS`, and sessions of another seed (see the test).
- CI attacks the release image with OWASP ZAP (`zap/scan.mjs`); red alerts fail it. A new route goes into `zap/plan.yaml`,
  with the status it should answer (`ZapPlanTest` checks). Reports: `zap/report/`, in CI the artifact `zap-report`.
- Load, spike and soak tests with k6: `node apps/server/k6/run.mjs smoke|load|spike|soak [port]`. CI runs only `smoke`, which has
  no limits on latency. Limits and user behaviour are in `k6/load.js`. `k6/yjs.js` mirrors the frames of `YProtocol.kt`;
  `pnpm test` checks it against the real Yjs.
- No Kotlin linter is configured, so match the surrounding style.
