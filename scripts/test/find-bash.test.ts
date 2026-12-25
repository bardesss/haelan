import { describe, it, expect } from 'vitest'
import { findBash } from './bash.ts'

const GIT = 'C:\\Program Files\\Git'
const on = (over: Partial<Parameters<typeof findBash>[0]> = {}) => findBash({
  platform: 'win32', ci: false,
  gitExecPath: () => 'C:/Program Files/Git/mingw64/libexec/git-core',
  exists: (path) => path === `${GIT}\\bin\\bash.exe`,
  ...over,
})

describe('findBash', () => {
  it('names Git Bash by its whole path on Windows, wherever git keeps its programs', () => {
    expect(on()).toBe(`${GIT}\\bin\\bash.exe`)
    expect(on({ gitExecPath: () => 'C:/Program Files/Git/clangarm64/libexec/git-core\n' })).toBe(`${GIT}\\bin\\bash.exe`)
  })

  // A bare name finds C:\Windows\System32\bash.exe from PowerShell, which starts WSL.
  it('finds none on Windows, rather than a bare name, without git or without its bash', () => {
    expect(on({ gitExecPath: () => null })).toBeNull()
    expect(on({ exists: () => false })).toBeNull()
  })

  it('never answers a bash beside Windows itself', () => {
    expect(on({ gitExecPath: () => 'C:/Windows/System32', exists: (path) => /system32/i.test(path) })).toBeNull()
  })

  it('fails in CI instead of finding none', () => {
    expect(() => on({ ci: true, gitExecPath: () => null })).toThrow(/Git Bash/)
    expect(on({ ci: true })).toBe(`${GIT}\\bin\\bash.exe`)
  })

  it('is plain bash everywhere else, without asking git', () => {
    const gitExecPath = () => { throw new Error('asked git') }
    for (const platform of ['linux', 'darwin'] as const) expect(on({ platform, gitExecPath, ci: true })).toBe('bash')
  })
})
