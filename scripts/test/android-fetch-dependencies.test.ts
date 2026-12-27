import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bash, needsBash } from './bash.ts'

beforeEach(needsBash)

const dirs: string[] = []
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

/** Runs the script with a Gradle that fails so many times, and a sleep that takes no time. */
function fetch(failures: number) {
  const dir = mkdtempSync(join(tmpdir(), 'haelan-fetch-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'ci'))
  cpSync(fileURLToPath(new URL('../../apps/android/ci/fetch-dependencies.sh', import.meta.url)), join(dir, 'ci/fetch-dependencies.sh'))
  writeFileSync(join(dir, 'gradlew'), `#!/usr/bin/env bash\necho "$*" >> calls\n[ "$(wc -l < calls)" -gt ${failures} ]\n`, { mode: 0o755 })
  const result = spawnSync(bash(), ['-c', 'sleep() { echo "slept $1"; }; export -f sleep; bash ci/fetch-dependencies.sh -Pone=1'], { cwd: dir, encoding: 'utf8' })
  expect(result.error).toBeUndefined()
  return { status: result.status, output: result.stdout, calls: readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') }
}

describe('fetching the Android dependencies', () => {
  it('runs Gradle once when everything is there, and passes the options on', () => {
    const { status, output, calls } = fetch(0)
    expect(status).toBe(0)
    expect(output).toBe('')
    expect(calls).toEqual(['--init-script ci/fetch-dependencies.init.gradle.kts fetchDependencies --console=plain -Pone=1'])
  })

  it('tries again after a while', () => {
    const { status, output, calls } = fetch(2)
    expect(status).toBe(0)
    expect(calls).toHaveLength(3)
    expect(output.match(/slept \d+/g)).toEqual(['slept 30', 'slept 60'])
  })

  it('fails after the fourth attempt, without waiting once more', () => {
    const { status, output, calls } = fetch(9)
    expect(status).toBe(1)
    expect(calls).toHaveLength(4)
    expect(output.match(/slept \d+/g)).toHaveLength(3)
    expect(output).toContain('::error::')
  })
})

describe('the Android workflow', () => {
  const yaml = readFileSync(new URL('../../.github/workflows/android.yml', import.meta.url), 'utf8')
  const job = (name: string) => yaml.split(/^ {2}(?=[a-z]+:$)/m).find((part) => part.startsWith(`${name}:\n`)) ?? ''

  it.each(['build', 'emulator'])('fetches in the %s job before the first other Gradle command', (name) => {
    const commands = [...job(name).matchAll(/^ {8}run: (.*fetch-dependencies\.sh|>-\n\s+\.\/gradlew|\.\/gradlew)/gm)].map((m) => m[1])
    expect(commands.length).toBeGreaterThan(1)
    expect(commands[0]).toBe('bash ci/fetch-dependencies.sh')
    expect(commands.slice(1).join()).not.toContain('fetch-dependencies')
  })

  it('lets only the build save the Gradle cache', () => {
    expect(job('emulator')).toContain('cache-read-only: true')
    expect(job('build')).not.toContain('cache-read-only')
    expect(job('build')).toContain("if: steps.gradle-cache.outputs.missing && github.event_name == 'pull_request'")
  })
})
