// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { createProjectRepository } from './repository'

beforeEach(() => sessionStorage.clear())

describe('project repository', () => {
  it('remembers the open file across a reload of the window', () => {
    expect(createProjectRepository().rememberedFile()).toBeNull()
    createProjectRepository().rememberFile('docs/a.md')
    expect(createProjectRepository().rememberedFile()).toBe('docs/a.md')
    createProjectRepository().rememberFile(null)
    expect(createProjectRepository().rememberedFile()).toBeNull()
  })
})
