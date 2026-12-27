import { describe, expect, it } from 'vitest'
import { canFormat, type DocumentState } from './model'

const local = (kind: 'markdown' | 'svg') =>
  ({ tag: 'local', kind, ref: { kind: 'local', path: 'a' } }) as unknown as DocumentState
const shared = (tag: 'connecting' | 'synced' | 'offline', role: 'owner' | 'viewer') =>
  ({ tag, role, ref: { kind: 'remote', docId: 'a' } }) as unknown as DocumentState

describe('canFormat', () => {
  it.each([
    ['a Markdown file', local('markdown'), true],
    ['another text file', local('svg'), false],
    ['a shared document', shared('synced', 'owner'), true],
    ['a shared document while offline', shared('offline', 'owner'), true],
    ['a shared document to read', shared('synced', 'viewer'), false],
    ['nothing', { tag: 'empty' } as DocumentState, false],
  ])('%s: %s', (_name, state, expected) => {
    expect(canFormat(state)).toBe(expected)
  })
})
