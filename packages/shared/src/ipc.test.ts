import { describe, expect, it } from 'vitest'
import {
  CredentialsSchema,
  BackgroundSchema,
  DocRefSchema,
  AssetSchema,
  DocStateSchema,
  ExternalUrlSchema,
  MAX_ASSET_BYTES,
  FileContentSchema,
  InstalledThemeIdSchema,
  MAX_FILE_BYTES,
  MenuCommandSchema,
  RelativePathSchema,
  SearchQuerySchema,
  ServerUrlSchema,
  SpellcheckLanguagesSchema,
} from './ipc'

describe('IPC payload schemas', () => {
  it('accepts ordinary relative paths and rejects empty or NUL-bearing ones', () => {
    expect(RelativePathSchema.safeParse('notes/today.md').success).toBe(true)
    expect(RelativePathSchema.safeParse('').success).toBe(false)
    expect(RelativePathSchema.safeParse('a\0b.md').success).toBe(false)
    expect(RelativePathSchema.safeParse(42).success).toBe(false)
  })

  it('limits file content in UTF-8 bytes, as reading does', () => {
    expect(FileContentSchema.safeParse('a'.repeat(MAX_FILE_BYTES)).success).toBe(true)
    expect(FileContentSchema.safeParse('語'.repeat(MAX_FILE_BYTES / 3 + 1)).success).toBe(false)
  })

  it('takes a text of one line to search for, and every option', () => {
    const query = { text: 'a', regex: false, caseSensitive: false, wholeWord: true }
    const ok = (value: unknown) => SearchQuerySchema.safeParse(value).success
    expect(ok(query)).toBe(true)
    expect(ok({ ...query, text: '' })).toBe(false)
    expect(ok({ ...query, text: 'a'.repeat(1001) })).toBe(false)
    expect(ok({ ...query, regex: undefined })).toBe(false)
    expect(ok({ ...query, root: '/' })).toBe(false)
  })

  it('accepts exactly the two doc ref shapes', () => {
    expect(DocRefSchema.safeParse({ kind: 'local', path: 'a.md' }).success).toBe(true)
    expect(DocRefSchema.safeParse({ kind: 'remote', docId: 'abc_123-X' }).success).toBe(true)
    expect(DocRefSchema.safeParse({ kind: 'remote', docId: '../etc/passwd' }).success).toBe(false)
    expect(DocRefSchema.safeParse({ kind: 'local', path: 'a.md', extra: 1 }).success).toBe(false)
    expect(DocRefSchema.safeParse({ kind: 'other' }).success).toBe(false)
  })

  it.each([
    '../../etc/passwd',
    '/home/me/.vscode/extensions/a/themes/a.json',
    '0123456789abcde',
    '0123456789abcdef0',
    '0123456789ABCDEF',
    '0123456789abcdef\n',
    '',
    7,
    null,
    { id: '0123456789abcdef' },
  ])('takes no theme id like %j', (id) => {
    expect(InstalledThemeIdSchema.safeParse('0123456789abcdef').success).toBe(true)
    expect(InstalledThemeIdSchema.safeParse(id).success).toBe(false)
  })

  it.each(['red', '#fff', '#11223344', '#1d0f14\n', '#1d0f14;x', 'url(x)', 7, null])(
    'takes no background like %j',
    (color) => {
      expect(BackgroundSchema.safeParse('#1d0f14').success).toBe(true)
      expect(BackgroundSchema.safeParse(color).success).toBe(false)
    },
  )

  it('only takes binary doc state', () => {
    expect(DocStateSchema.safeParse(new Uint8Array([1, 2])).success).toBe(true)
    expect(DocStateSchema.safeParse([1, 2]).success).toBe(false)
    expect(DocStateSchema.safeParse('AQI=').success).toBe(false)
  })

  it('reduces server addresses to an origin', () => {
    const parse = (value: unknown) => ServerUrlSchema.safeParse(value).data ?? null
    expect(parse('https://write.example.org/some/path?x=1')).toBe('https://write.example.org')
    expect(parse(' http://192.168.1.5:8080 ')).toBe('http://192.168.1.5:8080')
    expect(parse('write.example.org')).toBe('https://write.example.org')
    expect(parse('localhost:8080')).toBe('https://localhost:8080')
    expect(parse('ftp://example.org')).toBeNull()
    expect(parse('file:///etc/passwd')).toBeNull()
    expect(parse('')).toBeNull()
    expect(parse(42)).toBeNull()
  })

  it('validates credentials strictly', () => {
    expect(CredentialsSchema.safeParse({ username: 'ana', token: 't' }).success).toBe(true)
    expect(CredentialsSchema.safeParse({ username: '', token: 't' }).success).toBe(false)
    expect(CredentialsSchema.safeParse({ username: 'ana', token: 't', admin: true }).success).toBe(
      false,
    )
  })

  it('only takes spelling languages that ship with the app', () => {
    expect(SpellcheckLanguagesSchema.safeParse(['en-US', 'pt-BR']).success).toBe(true)
    expect(SpellcheckLanguagesSchema.safeParse([]).success).toBe(true)
    expect(SpellcheckLanguagesSchema.safeParse(['tlh']).success).toBe(false)
    expect(SpellcheckLanguagesSchema.safeParse('en-US').success).toBe(false)
  })

  it.each(['https://example.org', 'HTTP://EXAMPLE.ORG', 'mailto:a@b.c'])(
    'lets %s out of the app',
    (url) => {
      expect(ExternalUrlSchema.safeParse(url).success).toBe(true)
    },
  )

  it.each([
    '',
    'example.org',
    'file:///etc/passwd',
    'javascript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,x',
    'vscode://file/etc/passwd',
    'app://co-write/index.html',
    `https://example.org/${'x'.repeat(9000)}`,
    42,
  ])('keeps %j in', (url) => {
    expect(ExternalUrlSchema.safeParse(url).success).toBe(false)
  })

  it('limits image files to 20 MB of bytes', () => {
    expect(AssetSchema.safeParse(new Uint8Array(3)).success).toBe(true)
    expect(AssetSchema.safeParse(new Uint8Array(MAX_ASSET_BYTES)).success).toBe(true)
    expect(AssetSchema.safeParse(new Uint8Array(MAX_ASSET_BYTES + 1)).success).toBe(false)
    expect(AssetSchema.safeParse(new Uint8Array()).success).toBe(false)
    expect(AssetSchema.safeParse('PNG').success).toBe(false)
    expect(AssetSchema.safeParse([1, 2]).success).toBe(false)
  })

  it('knows the menu commands', () => {
    expect(MenuCommandSchema.safeParse('toggle-files').success).toBe(true)
    expect(MenuCommandSchema.safeParse('rm -rf').success).toBe(false)
  })
})
