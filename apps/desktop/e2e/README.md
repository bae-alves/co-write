# End-to-end tests

Real HTTP requests, WebSockets and Yjs documents against the release image of the server, with its
PostgreSQL. From the repository:

```sh
docker build -t ghcr.io/bae-alves/co-write-server:ci apps/server
node apps/desktop/e2e/run.mjs [port] [accounts|none|limits]
```

`run.mjs` starts a throwaway instance for each way to set up a server, one after the other:

| Instance   | Settings                                                  | Tests                     |
| ---------- | --------------------------------------------------------- | ------------------------- |
| `accounts` | `PUBLIC_URL`, a fake provider (`provider.mjs`) and GitHub | `accounts/`, `collab.e2e` |
| `none`     | `AUTH=none`, a low rate limit, no proxy                   | `none/`                   |
| `limits`   | a low rate limit behind a proxy, no `PUBLIC_URL`          | `limits/`                 |

## Equivalence classes

`classes.json` divides what a server can be given into classes: for each route, for each input, the
values that the server should treat alike. One value stands for its class, and where a class ends at a
number (a length, a port, an age), the values on both sides of it are classes of their own.

- `given(input, class, test)` in `client.ts` is the test of one class. It writes the class to a ledger
  when it passes.
- After all three instances, `run.mjs` compares the ledger with `classes.json`. It fails when a class
  is left, and when `apps/server/zap/plan.yaml` has a route without classes. `ZapPlanTest` sees to it
  that every route is in there. So a new route needs classes, and each of them a test that passes.

What the server does later than a test can wait (a nonce that expires, 30 days in the trash) is tested
by moving the time in its database, with `sql`.

## Not covered here

- What GitHub answers: the server only talks to the real one. `OAuthRoutesTest` has a fake.
- Settings that keep the server from starting: `AppConfig.fromEnv`.
- The windows of the desktop app. These tests use its `ticketSocket`, and otherwise only the server.
