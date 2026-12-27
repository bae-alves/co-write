import { isExternalUrl } from '@co-write/shared'

export type LinkTarget =
  | { readonly kind: 'anchor'; readonly id: string }
  /** `path` is relative to the project root. */
  | { readonly kind: 'file'; readonly path: string; readonly id: string | null }
  | { readonly kind: 'external'; readonly url: string }

/** The host an image would be loaded from; null if it isn't a web address. */
export function remoteHost(src: string): string | null {
  return /^https?:/i.test(src) && URL.canParse(src) ? new URL(src).host : null
}

export const fileName = (path: string): string => path.split('/').at(-1) ?? path

/** `path`, relative to the folder of `from`, as a path from the project root; null if it leaves it. */
export function resolvePath(path: string, from: string): string | null {
  const parts = path.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/')
}

/** `path` as a link in the file `from` names it; both are from the project root. */
export function relativePath(path: string, from: string): string {
  const parts = path.split('/')
  const folders = from.split('/').slice(0, -1)
  let shared = 0
  while (shared < folders.length && folders[shared] === parts[shared]) shared++
  return [...folders.slice(shared).map(() => '..'), ...parts.slice(shared)].join('/')
}

/** `path` for `[text](here)`: with all that means something else there in its %-form. */
export const encodeLink = (path: string): string =>
  path.replace(
    /[\s%#?()<>\\]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  )

/**
 * Where a link in the open document leads; null for anything the app won't follow. `from` is the
 * open file's path in the project, or null for a shared document, which has no files around it.
 */
export function resolveLink(href: string, from: string | null): LinkTarget | null {
  if (isExternalUrl(href)) return { kind: 'external', url: href }
  // Any other scheme, and `//host/path`.
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) return null
  const [, rawPath = '', rawId = ''] = /^([^?#]*)(?:\?[^#]*)?(?:#(.*))?$/s.exec(href) ?? []
  let path: string
  let id: string
  try {
    path = decodeURIComponent(rawPath)
    id = decodeURIComponent(rawId).toLowerCase() // as heading ids are
  } catch {
    return null
  }
  if (path === '') return id ? { kind: 'anchor', id } : null
  if (from === null || path.endsWith('/') || path.includes('\0')) return null
  const resolved = resolvePath(path, from)
  return resolved ? { kind: 'file', path: resolved, id: id || null } : null
}
