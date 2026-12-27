# Claude Code setup

How this repo is set up for Claude Code, following
[Set up Claude Code in a monorepo or large codebase](https://code.claude.com/docs/en/large-codebases).
Everything below is committed unless marked _local_.

## What is in place

| File                                                 | Purpose                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `CLAUDE.md`                                          | Repo-wide rules (checks, MVI boundary, mirrored contracts, commit style) and a pointer to the code map       |
| `docs/CODEMAP.md`                                    | Navigation map: commands, directory responsibilities, flows, where-to-look table, grep conventions, traps    |
| `apps/desktop/CLAUDE.md`                             | Electron security boundary, IPC validation, test layout. Loads when Claude works in `apps/desktop/`          |
| `apps/server/CLAUDE.md`                              | Ktor feature layout, wiring, `AUTH=none` rule, JDBC test switches. Loads when Claude works in `apps/server/` |
| `apps/desktop/.claude/skills/ipc-channel/SKILL.md`   | Step-by-step recipe for adding an IPC channel across shared → preload → main → renderer                      |
| `apps/server/.claude/skills/server-feature/SKILL.md` | Recipe for a new endpoint, feature, or SQL migration (including `SchemaRepository.MIGRATIONS`)               |
| `.claude/settings.json`                              | `permissions.deny` `Read` rules for build output: `out/`, `dist/`, `build/`, `.gradle/`, `.kotlin/`          |
| `.gitignore`                                         | Now ignores `.claude/settings.local.json` (personal) and `.claude/worktrees/`                                |

Start Claude from the **repo root**. Most changes cross `packages/shared` and one app, and starting at the root
loads the root `CLAUDE.md` immediately and each app's `CLAUDE.md` and skills on demand. Project settings are not
inherited from parent directories, so a session started inside `apps/desktop/` won't apply the root deny rules.

The deny rules end in `/**/*`, so Claude can still `ls` those directories but not open the files in them. They
cover Claude's file tools and recognised Bash file commands. A `grep -r` over a parent directory still lists matches.

## Considered and left out

| Guide item                                          | Why not here                                                                                                                                                                                                                                                                                                                              |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `claudeMdExcludes`                                  | No vendored, legacy, or other-team directories: every `CLAUDE.md` is relevant to somebody's task                                                                                                                                                                                                                                          |
| `worktree.sparsePaths`                              | ~180 tracked files; a full checkout is already small and fast                                                                                                                                                                                                                                                                             |
| `worktree.symlinkDirectories`                       | pnpm keeps per-package `node_modules` (`apps/desktop/node_modules`) next to the root one. Linking only the root leaves the desktop unresolvable, and `pnpm install` in the worktree would write through the link into the main checkout. Run `pnpm install --frozen-lockfile` in a new worktree instead: it hardlinks from the pnpm store |
| `additionalDirectories` / `--add-dir`               | Single repo, started from the root, so everything is already in reach                                                                                                                                                                                                                                                                     |
| `.claude/rules/` path-scoped rules                  | Per-directory `CLAUDE.md` fits better: each app's rules live next to its code                                                                                                                                                                                                                                                             |
| Stop hook proposing CLAUDE.md edits                 | Runs on every turn; at this size, updating the docs in the PR that changes the code is cheaper                                                                                                                                                                                                                                            |
| SessionStart plugin recommender, plugins, MCP index | One small team and no internal plugins or code-search service to point at                                                                                                                                                                                                                                                                 |
| `enabledPlugins` for code intelligence              | It would break sessions on machines without the language server binary. Opt in per machine (below)                                                                                                                                                                                                                                        |

## Manual steps (per machine)

Code intelligence (go to definition, find references) for the TypeScript side:

```sh
npm install -g typescript-language-server typescript
claude   # then, at the prompt:
/plugin install typescript-lsp@claude-plugins-official
```

If the marketplace is missing, run `/plugin marketplace add anthropics/claude-plugins-official` first. Kotlin has no
language server installed on the current machine. Check the [code intelligence list](https://code.claude.com/docs/en/plugins/code-intelligence)
before adding one for `apps/server`.

To confirm which instruction files loaded in a session, run `/context all` and look under **Memory files**.

## Keeping it current

- Update `docs/CODEMAP.md` in the same PR that moves an entry point, renames a symbol it lists, or adds a feature directory.
- Keep the root `CLAUDE.md` under 200 lines and `docs/CODEMAP.md` under 150. Anything subsystem-specific belongs in that
  app's `CLAUDE.md` or a skill.
