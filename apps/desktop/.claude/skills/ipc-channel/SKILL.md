---
name: ipc-channel
description: Adding or changing an IPC channel between the co-write renderer and the Electron main process (window.api, IpcChannel, preload, main/ipc.ts).
---

# Add or change an IPC channel

The renderer is untrusted. Every channel gets a name, a typed function, a zod payload schema, and a
handler that validates both the sender and the payload.

Strict TDD: write the tests from steps 2 and 5 first and see them fail. Then edit these in order:

1. `packages/shared/src/channels.ts`: add the key to `IpcChannel` as `'<area>:<verb>'`. This file must stay
   free of runtime imports, because the sandboxed preload imports only this file.
2. `packages/shared/src/ipc.ts`: add the method to `CoWriteApi`. Add a zod schema for any new payload shape
   next to the existing ones (`RelativePathSchema`, `DocRefSchema`, …), plus a test in `packages/shared/src/ipc.test.ts`.
3. `apps/desktop/src/preload/index.ts`: add the method to the `api: CoWriteApi` object using `invoke(IpcChannel.x, …)`.
   Push events (main → renderer) follow the `onMenuCommand` pattern instead.
4. `apps/desktop/src/main/ipc.ts`: inside `registerIpc`, call `handle(IpcChannel.x, z.tuple([...]), async (event, [...]) => …)`.
   Use `NoArgs` for no payload. Any path argument must go through `resolveInsideRoot` (`main/paths.ts`).
   Anything new that main needs comes in through `IpcDeps`, so tests can fake it.
5. Test the handler in `apps/desktop/src/main/ipc.test.ts`: `handlers.get(IpcChannel.x)` or `call(IpcChannel.x, …)`.
   Cover the rejected payload too.
6. Call it from the renderer **only** inside a feature's `repository.ts`, via `desktopApi()` / `requireApi()` from
   `renderer/src/server/repository.ts`. ESLint rejects `window.api` anywhere else.

Check: `pnpm typecheck && pnpm test` from the repo root.
