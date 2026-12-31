# apps/desktop

Electron app in three processes: `src/main` (privileged), `src/preload` (`window.api`), `src/renderer` (React).

- Feature rules (which file may import what, what each feature owns): `src/renderer/src/features/README.md`.
  New renderer code goes into a feature's `model.ts` / `view.tsx` / `intent.ts` / `repository.ts`, never into `app/`.
- Security boundary: keep `contextIsolation`, `sandbox`, no `nodeIntegration`. Every IPC payload is validated
  with zod in `main/ipc.ts` `handle(...)`, and file paths go through `main/paths.ts` `resolveInsideRoot`.
  Private keys never leave main; the renderer may only ask main to sign (`signLogin`).
- Adding an IPC channel touches four files in order; use the `ipc-channel` skill.
- Nothing remote may load: CSP comes from `main/csp.ts` `buildCsp`, and `connect-src` only allows the chosen server.
- Tests live next to their source (`*.test.ts(x)`, jsdom). `e2e/` needs a running server (`CO_WRITE_E2E_SERVER`)
  and isn't part of `pnpm test`; `node e2e/run.mjs [port]` starts them from the image `:ci`, as CI does.
  It fails when a class of `e2e/classes.json` has no passing test, so a new route or rule needs one (`e2e/README.md`).
- Run commands from this directory: `pnpm exec vitest run <file>` for one file,
  `pnpm typecheck` for all three tsconfigs (node, web, e2e).
