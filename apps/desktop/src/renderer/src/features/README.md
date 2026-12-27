# Feature layout (MVI + Repository)

Every feature has the same files. Imports flow one way: `view → intent → (model, repository)`.

| File            | Role                                                                                                 | May import               |
| --------------- | ---------------------------------------------------------------------------------------------------- | ------------------------ |
| `model.ts`      | Zustand store, one immutable state at a time, guarded by a DFA (`createDfaModel`). No I/O, no logic. | `kit/`                   |
| `view.tsx`      | Passive. Renders `model` state; turns user events into intents.                                      | `model`, `intent`, UI    |
| `intent.ts`     | Everything else: decides, calls the repository, computes the next state and moves the model.         | `model`, `repository`    |
| `repository.ts` | The **only** code that touches the outside world (HTTP, WebSocket, `window.api`, storage).           | nothing from the feature |

ESLint enforces this (`eslint.config.js`). Repositories are injected into intents via a `create…Intents(deps)`
factory so intents are tested with fakes and no network. A feature without outside-world access has no
repository (`preview`, `editor`); one without state of its own has no model (`commands`, `links`). Intents may call other
features' intents and read their models; that is how features cooperate.

| Feature         | What it owns                                                                                                                                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workbench`     | Which of the three columns (files, source, preview) are visible; the open dialog; the window title.                                                                                                                              |
| `project`       | The local folder opened through main: its tree of documents and images, new files, on-disk changes.                                                                                                                              |
| `document`      | The open document's session. Its repository owns the `Y.Doc`, the y-websocket provider and the local persistence; the model is a DFA over `local` / `image` / `connecting` / `synced` / `offline` / …. Only `image` has no text. |
| `editor`        | The open editor as the rest of the app sees it: cursor position, word count, and the commands, reveals and focus that menus and other features send to it through an `EditorHandle`.                                             |
| `preview`       | What the preview column shows: the sanitized HTML tree of a Markdown document and which source line to keep in view, the drawing of an SVG file, the text of a diagram file, or an image file.                                   |
| `settings`      | What the user changed about the app on this machine (font size, tabs, wrapping, spelling, …), kept in `localStorage` and followed across windows. The schema is `kit/settings.ts`.                                               |
| `assets`        | The images of the open folder that are on screen, as `blob:` addresses: loaded when needed, followed when they change on disk, freed when idle. Also stores pasted and dropped ones.                                             |
| `diagrams`      | The drawings of Mermaid and PlantUML texts that are on screen, by their text: drawn one at a time by engines loaded when needed, kept for a while, and never while the author is still typing.                                   |
| `viewer`        | The zoom of the image that is open on its own: a file, or a diagram.                                                                                                                                                             |
| `links`         | Follows links from the preview (click) and the source (Ctrl+click): anchors, files of the project, web and mail addresses through main.                                                                                          |
| `account`       | Sign-in state, the session token (stored encrypted by main) and the keys that sign in (this machine's, held by main; the account's).                                                                                             |
| `shared-docs`   | The server's document list for the signed-in user: create, publish a local file, invite.                                                                                                                                         |
| `commands`      | Routes native menu commands to the intents above.                                                                                                                                                                                |
| `server-status` | Which server the app talks to (chosen at runtime), whether it is up, and how it signs people in.                                                                                                                                 |

Shared HTTP plumbing (`apiRequest`, `desktopApi`) lives in `src/server/repository.ts`.
