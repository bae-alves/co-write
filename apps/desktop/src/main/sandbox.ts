import type { App } from 'electron'

/**
 * Why the packaged app must not open: it shows what other people wrote, and without Chromium's
 * sandbox a page that breaks out of its rules can do all that the user can. The start script of an
 * AppImage takes the sandbox away, and says nothing, where the system does not allow it one. Null
 * if there is a sandbox.
 */
export const sandboxProblem = (
  app: Pick<App, 'isPackaged'> & { commandLine: Pick<App['commandLine'], 'hasSwitch'> },
): string | null =>
  app.isPackaged && app.commandLine.hasSwitch('no-sandbox')
    ? `It opens documents by other people, so it only runs in Chromium's sandbox, and it was started with --no-sandbox.

If you did not do that, the AppImage did: this system does not allow it a sandbox. Ubuntu 24.04 and later only allow it to installed programs. Install the .deb instead:
https://github.com/bae-alves/co-write/releases`
    : null
