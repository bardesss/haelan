import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { win32 } from 'node:path'
import type { TestContext } from 'vitest'

interface Machine {
  platform: NodeJS.Platform
  ci: boolean
  /** What `git --exec-path` prints, or null without a git that answers. */
  gitExecPath: () => string | null
  exists: (path: string) => boolean
}

/**
 * The bash to run a workflow step's shell with, or null when this machine has none that can.
 *
 * By its whole path on Windows. From PowerShell the name `bash` finds the launcher of WSL, which
 * runs nothing without a Linux that has bash, and held on to the temp folders (#665). Git's own
 * `bin\bash.exe` also puts its `sed`, `cat` and `chmod` on the PATH, which PowerShell's lacks.
 *
 * CI never gets null: there a missing bash has to turn the run red, not skip the tests.
 */
export function findBash({ platform, ci, gitExecPath, exists }: Machine): string | null {
  if (platform !== 'win32') return 'bash'
  const execPath = gitExecPath()?.trim() ?? ''
  // <Git>\mingw64\libexec\git-core, with mingw64 named after the machine's own architecture.
  const bash = execPath === '' ? null : win32.join(win32.resolve(execPath, '..', '..', '..'), 'bin', 'bash.exe')
  if (bash !== null && exists(bash)) return bash
  if (ci) throw new Error('No Git Bash found beside git, and CI must run these tests')
  return null
}

const BASH = findBash({
  platform: process.platform,
  ci: Boolean(process.env.CI),
  gitExecPath: () => {
    const { status, stdout } = spawnSync('git', ['--exec-path'], { encoding: 'utf8' })
    return status === 0 ? stdout : null
  },
  exists: existsSync,
})

const MISSING = 'These tests need Git Bash, and there is none beside git: install Git for Windows to run them'

let told = false

/**
 * For `beforeEach`: skips a test that runs a script when this machine has no bash for it. Said once
 * per file as well, since the default reporter counts skipped tests without giving their reason.
 */
export function needsBash({ skip }: TestContext): void {
  if (BASH === null && !told) {
    told = true
    console.warn(`Skipped. ${MISSING}`)
  }
  skip(BASH === null, MISSING)
}

/** The bash found, for a test behind `needsBash`. */
export function bash(): string {
  if (BASH === null) throw new Error(MISSING)
  return BASH
}
