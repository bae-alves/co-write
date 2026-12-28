/**
 * Content-Security-Policy for the renderer. Dev needs inline scripts/HMR sockets; prod does not.
 * The renderer may connect to the chosen server only (and to nothing before one is chosen).
 * Images from elsewhere tell their host who reads what, so the user has to turn them on.
 */
export function buildCsp(options: {
  dev: boolean
  serverOrigin: string | null
  remoteImages: boolean
}): string {
  const { dev, serverOrigin, remoteImages } = options
  const server = serverOrigin ? [serverOrigin, serverOrigin.replace(/^http/, 'ws')] : []
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': dev ? ["'self'", "'unsafe-inline'"] : ["'self'"],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:', ...(remoteImages ? ['https:'] : [])],
    'connect-src': ["'self'", ...server, ...(dev ? ['ws://localhost:*'] : [])],
    'object-src': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
  }
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ')
}
