import { describe, expect, it } from 'vitest'
import { sandboxProblem } from './sandbox'

const started = (isPackaged: boolean, ...switches: string[]) => ({
  isPackaged,
  commandLine: { hasSwitch: (name: string) => switches.includes(name) },
})

describe('sandboxProblem', () => {
  it('has none with the sandbox', () => {
    expect(sandboxProblem(started(true))).toBeNull()
    expect(sandboxProblem(started(true, 'inspect'))).toBeNull()
  })

  it('says why the app does not open without it, and what to do', () => {
    const problem = sandboxProblem(started(true, 'no-sandbox'))
    expect(problem).toContain('--no-sandbox')
    expect(problem).toContain('.deb')
    expect(problem).toContain('https://github.com/bae-alves/co-write/releases')
  })

  it('leaves development alone', () => {
    expect(sandboxProblem(started(false, 'no-sandbox'))).toBeNull()
  })
})
