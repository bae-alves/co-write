# co-write

A desktop-first collaborative Markdown editor with live preview: Overleaf, but for Markdown.
Files on the left, tabs over source and preview next to them, each column toggled from the top
left. See [PLAN.md](PLAN.md) for the architecture and roadmap.

- **Local folders.** Open a folder or a single file and edit what is in it, in tabs that keep their place, their undo history and their unsaved changes. Create, rename, move and trash them; nothing is ever overwritten by that. Save with `Ctrl+S`, or let the settings save for you. Unsaved drafts survive restarts.
- **Many formats.** Markdown first, but also RTF and PDF with a preview, and JSON, YAML, CSV, source code and other text in color. See [File types](#file-types).
- **Themes.** Classic Dark and Light, WolfRose Dark and Light, and those of VS Code. See [Themes](#themes).
- **Finding your way.** Go to a file by some letters of its name, search all files (also with regular expressions, unsaved text included), jump along the outline, and go back to where you were.
- **A real editor.** Several cursors, folding, find and replace, auto-closing brackets and markup, and spelling in six languages that never goes online.
- **Help with Markdown.** Bold, headings, lists, links, tables and more by shortcut, menu or right-click, on every cursor at once. File names, headings and code languages complete themselves, numbered lists renumber, and tables can be lined up.
- **A complete preview.** Math (KaTeX), highlighted code, front matter, footnotes and links that lead somewhere. It scrolls together with the source, tasks can be ticked in it, and images from the web only load if you allow it in the settings.
- **Images.** PNG, JPEG, GIF, WebP, AVIF, BMP, ICO and SVG, from the folder or in an ` ```svg ` block. They follow changes on disk, open on their own with zoom and pan, and are added by pasting or dropping them.
- **Diagrams.** Mermaid and PlantUML, in a ` ```mermaid ` or ` ```plantuml ` block or a file (`.mmd`, `.puml`, …). They are drawn as you type and never leave the machine; click one to enlarge it. PlantUML can't include other files or its standard library.
- **Export and print.** One HTML file that holds everything, a PDF, or paper, with images, diagrams and formulas. Nothing in an exported file runs or loads from elsewhere.
- **Shared documents.** Connect to a co-write server, share any text file or create a document, invite editors or viewers. Edits sync live (Yjs CRDT) with cursors and presence, and keep working offline.
- **Your own server.** There is no central server: anyone can run one with `docker compose up`.

## File types

| Kind                                                     | Source | Preview                                                     |
| -------------------------------------------------------- | ------ | ----------------------------------------------------------- |
| Markdown (`.md`, `.markdown`, …)                         | yes    | the rendered document                                       |
| RTF (`.rtf`)                                             | yes    | paragraphs, alignment, bold, italic, underline and the like |
| SVG, Mermaid (`.mmd`), PlantUML (`.puml`)                | yes    | the drawing                                                 |
| JSON, YAML, TOML, XML, CSV, `.txt`, logs, source code, … | yes    | none                                                        |
| Names like `Makefile`, `Dockerfile`, `.env`, `LICENSE`   | yes    | none                                                        |
| PDF (`.pdf`)                                             | none   | the pages, with zoom                                        |
| Images (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO)            | facts  | the image, with zoom                                        |

Text files have to be UTF-8. Others are not opened, as saving would damage them.

## Themes

Choose one in the settings (`Ctrl+,`). It colors everything: the editor, the preview, diagrams and
exported HTML. PDFs and prints are always dark on white.

Color themes made for VS Code work, too:

- **Installed in VS Code.** Those of your extensions are in the list already (of VS Code and VSCodium). Choosing one adds it.
- **From a file.** _Import VS Code theme…_ takes the `.json` file of a theme, often called
  `something-color-theme.json`. Adding one with the same name again replaces it.
- **Anything else.** For VS Code's own themes, or a file that builds on another: choose the theme in VS Code, run
  _Developer: Generate Color Theme From Current Settings_, save what it writes and import that.

co-write only reads the colors of a theme. What a theme leaves out is made of the colors it has.

## Install the app

Download it from the [latest release](https://github.com/bae-alves/co-write/releases/latest) (Linux only).
On Debian and Ubuntu, take the `.deb`:

```sh
sudo apt install ./co-write-*-amd64.deb
```

Elsewhere, take the AppImage. It needs FUSE 2 (`fuse2` on Arch, `fuse-libs` on Fedora), and only opens
where the system allows it a sandbox, which Ubuntu 24.04 and later do not:

```sh
chmod +x co-write-*.AppImage && ./co-write-*.AppImage
```

Open a folder (`Ctrl+O`) or a file (`co-write notes.md`) to write locally. It is made the default
for Markdown only; for the other file types, pick it under "Open with". To write together, click
**No server · Connect…** in the status bar and enter your server's address. co-write does not update
itself; download a new release to upgrade.

## Run your own server

One container plus PostgreSQL, configured in one `.env`. Copy [`deploy/`](deploy) (the compose file
and `.env.example`) to the machine and start it:

```sh
cd deploy
cp .env.example .env       # git ignores .env, so your settings stay out of commits
$EDITOR .env               # pick AUTH, set DATABASE_PASSWORD
docker compose up -d       # the server on :8080, PostgreSQL in a named volume
```

The first line of `.env` decides how the instance works:

- **`AUTH=none`** for a home server, a LAN or a VPN: no accounts, everyone who can reach the server
  edits every document, and people only pick a name for their cursor. The server makes no outbound
  connections at all. **Never expose such an instance to the internet.**
- **`AUTH=accounts`** (the default) for anything public: per-document roles, and accounts that sign
  in with a key the app keeps per machine (no passwords), optionally with GitHub or any OpenID
  Connect provider. Put the server behind a reverse proxy with TLS (Caddy, nginx, Traefik) so the
  app connects over `https://` and `wss://`; the proxy must pass WebSocket upgrades through for
  `/ws/`. Then set `PUBLIC_URL` to the address people use (sign-ins are bound to it, and OAuth needs
  it for its callback) and `TRUST_PROXY=true` (so rate limits see real client addresses).

Upgrade with `docker compose pull && docker compose up -d`; pin a release with `CO_WRITE_VERSION`
in `.env`. The image is `ghcr.io/bae-alves/co-write-server`, built from
[`apps/server/Dockerfile`](apps/server/Dockerfile).

## Prerequisites

Node 22+, pnpm 10, JDK 21, Docker (for PostgreSQL).

## Develop

```sh
pnpm install
docker compose up -d postgres      # PostgreSQL on :5432
pnpm server:run                    # Ktor on :8080, migrates the database (see apps/server/.env.example)
pnpm dev                           # Electron + Vite; connect to http://localhost:8080 from the status bar
```

`AUTH=none pnpm server:run` runs the server without accounts.

| Shortcut                      | Action                                       |
| ----------------------------- | -------------------------------------------- |
| `Ctrl+O`                      | Open folder                                  |
| `Ctrl+N`                      | New file in the folder                       |
| `Ctrl+S` / `Ctrl+Shift+S`     | Save the local file / under a new name       |
| `F2`                          | Rename or move the file selected in the tree |
| `Ctrl+Shift+P`                | Run any command by some of its name          |
| `Ctrl+P`                      | Go to a file by some of its name             |
| `Ctrl+Shift+F`                | Find in all files of the folder              |
| `Ctrl+Shift+O`                | Outline of the document                      |
| `Ctrl+Alt+-` / `Ctrl+Shift+-` | Back / forward, as the mouse buttons for it  |
| `Ctrl+W` / `Ctrl+Shift+W`     | Close the tab / the window                   |
| `Ctrl+PageDown` / `PageUp`    | Next / previous tab                          |
| `Ctrl+,`                      | Settings                                     |
| `Ctrl+Shift+B`                | Toggle the files column                      |
| `Ctrl+Shift+E`                | Toggle the source column                     |
| `Ctrl+Shift+V`                | Toggle the preview column                    |
| `Alt+Z`                       | Wrap long lines                              |
| `Ctrl+Shift+0`                | Reset the zoom of the window                 |
| `Ctrl+B` / `Ctrl+I`           | Bold / italic                                |
| `Ctrl+Shift+X` / `Ctrl+E`     | Strikethrough / inline code                  |
| `Ctrl+K`                      | Link, or the address of the one there        |
| `Ctrl+1` … `6` / `Ctrl+0`     | Heading / paragraph                          |
| `Ctrl+Shift+8` / `7` / `9`    | Bullet / numbered / task list                |
| `Ctrl+Shift+.`                | Quote                                        |
| `Ctrl+Space`                  | Complete a path, heading or language         |
| `Ctrl+F` / `Ctrl+H`           | Find / replace in the file                   |
| `F3` / `Shift+F3`             | Next / previous match                        |
| `Ctrl+G`                      | Go to line                                   |
| `Ctrl+D`                      | Also select the next occurrence              |
| `Ctrl+Alt+↑` / `Ctrl+Alt+↓`   | Add a cursor above / below                   |
| `Ctrl+Shift+[` / `]`          | Fold / unfold the section                    |
| `Ctrl+/`                      | Comment out (`<!-- -->`) or uncomment        |
| `Ctrl+click`                  | Follow the link in the source                |
| Middle-click a tab            | Close it                                     |
| Right-click a file            | Rename, reveal, copy its path, trash it      |
| Double-click the preview      | Go to that block in the source               |
| Click an image                | Open its file                                |
| Click a diagram               | Enlarge it; `Esc` closes it                  |
| Paste or drop an image        | Store it in `assets/` and link it            |
| `Ctrl+wheel`, `+`, `-`        | Zoom the open image, diagram or PDF          |
| `0` / `1`                     | Fit the open image / show it at 100%         |

The commands behind the menus, with their shortcuts, are listed in
[`packages/shared/src/commands.ts`](packages/shared/src/commands.ts).

## Check

```sh
pnpm lint && pnpm typecheck && pnpm test && pnpm build   # desktop + shared
pnpm server:test                                         # server; set TEST_DATABASE_URL to also run the JDBC tests
CO_WRITE_E2E_SERVER=http://localhost:8080 pnpm test:e2e  # real Yjs clients against a running server
```

CI gives the end-to-end tests an instance of their own, in Docker:

```sh
docker build -t ghcr.io/bae-alves/co-write-server:ci apps/server
node apps/desktop/e2e/run.mjs       # or with a port, if 8080 is taken
```

How the server does under load, with [k6](https://k6.io) in Docker, against an instance of its own:

```sh
docker build -t ghcr.io/bae-alves/co-write-server:ci apps/server
node apps/server/k6/run.mjs load    # or spike, soak (an hour), smoke (a minute)
```

## Package

```sh
pnpm package                       # Linux AppImage + .deb into apps/desktop/dist (Linux is the only target)
docker build -t co-write-server apps/server
```

Pushing a `v*` tag runs `.github/workflows/release.yml`: once every check of CI has passed, it attaches
the AppImage and the `.deb` to a GitHub Release and pushes the server image as `:vX.Y.Z` and `:latest`.

## Layout

```text
apps/desktop      Electron: src/main (privileged), src/preload (window.api), src/renderer (React)
apps/server       Ktor: auth, documents, WebSocket rooms, PostgreSQL
packages/shared   IPC and API contracts shared by main, preload and renderer
deploy            docker compose file and .env.example for running an instance
```

## License

[AGPL-3.0](LICENSE)
