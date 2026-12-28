// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { createProjectRepository } from './repository'

beforeEach(() => sessionStorage.clear())

describe('project repository', () => {
  it('remembers the open files across a reload of the window', () => {
    expect(createProjectRepository().rememberedFiles()).toBeNull()
    const files = { paths: ['docs/a.md', 'b "c".md'], shown: 'docs/a.md' }
    createProjectRepository().rememberFiles(files)
    expect(createProjectRepository().rememberedFiles()).toEqual(files)
    createProjectRepository().rememberFiles({ paths: [], shown: null })
    expect(createProjectRepository().rememberedFiles()).toEqual({ paths: [], shown: null })
  })

  it.each(['docs/a.md', '{', 'null', '{"paths":"a.md","shown":null}', '{"paths":[1],"shown":""}'])(
    'makes nothing of %s',
    (stored) => {
      createProjectRepository().rememberFiles({ paths: ['a.md'], shown: 'a.md' })
      sessionStorage.setItem(sessionStorage.key(0)!, stored)
      expect(createProjectRepository().rememberedFiles()).toBeNull()
    },
  )
})
