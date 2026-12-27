export const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Main's error, without Electron's "Error invoking remote method …" wrapping. */
export const remoteMessage = (error: unknown): string =>
  message(error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
