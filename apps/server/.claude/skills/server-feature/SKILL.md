---
name: server-feature
description: Adding a co-write server endpoint, feature, or SQL migration in apps/server (Ktor route, intent, repository, schema change).
---

# Add a server endpoint, feature, or migration

Paths below are relative to `apps/server/src/main/kotlin/dev/cowrite/server/`.

Strict TDD: write the tests a section names before its other steps, and see them fail.

## Endpoint in an existing feature

1. `features/<f>/<F>Model.kt`: add a sealed `…Result` for the outcomes. Keep it pure: no Ktor, no repositories.
2. `features/<f>/<F>Repository.kt`: add the method to the interface and to `Jdbc<F>Repository`. Use
   `dataSource.db { connection -> … }` and `connection.transaction { … }` from `db/JdbcRepository.kt`.
3. `features/<f>/<F>Intent.kt`: add the method on `<F>Intents`. No `io.ktor` imports.
4. `features/<f>/<F>Route.kt`: add the `@Serializable` `…Request`/`…Response` and the route inside
   `Route.<f>Routes`. Authenticate with `call.requireUser(auth) ?: return@get` and parse bodies with
   `call.receiveOrBadRequest<T>() ?: return@post` (both in `AuthRoute.kt`). Map each result to a status, and send
   errors as `ErrorResponse(...)`.
5. Mirror the DTOs in `packages/shared/src/api.ts`, add them to `ContractTest`, and update `packages/shared/contract.json` as it says. The desktop calls them through `apiRequest` in a feature `repository.ts`.
6. Tests: `src/test/kotlin/.../features/<f>/<F>RoutesTest.kt` (via `testDependencies(...)` and the fakes in `Fakes.kt`)
   and `<F>IntentTest.kt` where logic lives. Add the new fake method to `Fakes.kt`.
7. Add a request for it to `zap/plan.yaml`, or `ZapPlanTest` fails: ZAP only attacks what is listed there.

## New feature

Do the steps above in a new `features/<f>/`. Then build `Jdbc<F>Repository(dataSource)` and `<F>Intents` in `Main.kt`
`main()`, add a field to `Dependencies` (`Application.kt`), register `<f>Routes(...)` in `Application.module`'s
`routing {}`, and extend `testDependencies` in `Fakes.kt`. Accounts-only routes go inside the `if (dependencies.auth.accounts)` block.

## Migration

1. Add `src/main/resources/db/V<n+1>__<what>.sql`. Never edit a migration that has shipped.
2. Append its file name to `SchemaRepository.MIGRATIONS` in `db/SchemaRepository.kt`, or it never runs.
3. Cover it in `src/test/kotlin/.../db/JdbcRepositoriesTest.kt`. It runs only with
   `TZ=UTC TEST_DATABASE_URL=jdbc:postgresql://localhost:5432/cowrite_test ./gradlew test`. CI always runs it.

Check: `./gradlew test` (includes `ArchitectureTest`), and `pnpm typecheck` if `packages/shared` changed.
