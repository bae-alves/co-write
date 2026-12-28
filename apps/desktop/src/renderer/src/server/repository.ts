import type { CoWriteApi } from '@co-write/shared'

let server: string | null = null

/**
 * Reads the server chosen in this app (an origin), once at startup. Choosing another one reloads
 * the page (main's CSP follows the server), so it never changes while the page lives.
 */
export async function loadServer(): Promise<string | null> {
  server = (await desktopApi()?.getServer()) ?? null
  return server
}

/** The server loaded by `loadServer`, or null when none is chosen. */
export const serverUrl = (): string | null => server

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

const TIMEOUT_MS = 10_000

/** Shared HTTP plumbing for feature repositories that talk to the server's JSON API. */
export async function apiRequest<T>(
  path: string,
  options: { method?: string; token?: string | null; body?: unknown } = {},
): Promise<T> {
  if (!server) throw new ApiError(0, 'Choose a server first.')
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  let response: Response
  try {
    response = await fetch(new URL(path, server), {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new ApiError(0, 'Server unreachable')
  }
  if (response.status === 204) return undefined as T
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
        ? body.error
        : `Server responded ${response.status}`
    throw new ApiError(response.status, message)
  }
  return body as T
}

/** `window.api`, or `null` when the renderer runs outside Electron (e.g. in a plain browser). */
export function desktopApi(): CoWriteApi | null {
  return (window as Window & { api?: CoWriteApi }).api ?? null
}

/** `window.api`; outside Electron, throws `error`. */
export function requireApi(error: string): CoWriteApi {
  const api = desktopApi()
  if (!api) throw new Error(error)
  return api
}
