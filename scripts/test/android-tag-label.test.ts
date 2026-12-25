import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bash, needsBash } from './bash.ts'

// For android 0.14.0 the relabel step asked for the list of merged pull requests 16 seconds after
// the merge. #593 was not in the answer, so the step said there was nothing to do and passed. The
// label stayed `autorelease: pending`, and no release pull request was opened until it was changed
// by hand.
//
// release-label-loop.test.ts checks that the step is there. This runs its real shell, in a real
// repository against a fake `gh`, the way release-waits-for-tag.test.ts does.
const yaml = readFileSync(new URL('../../.github/workflows/android-tag.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const releaseYaml = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const RELABEL = 'Tell release-please this one is done with'
const PENDING = 'autorelease: pending'
const TAGGED = 'autorelease: tagged'

/** One step of a workflow, from its name up to the next step or the end. */
function step(text: string, label: string): string {
  const [, rest] = text.split(`      - name: ${label}\n`)
  expect(rest, `step "${label}" is missing`).toBeDefined()
  return rest!.split(/^ {6}(?:- |#)/m)[0]!
}

function relabelScript(): string {
  const [, body] = step(yaml, RELABEL).split(/^ {8}run: \|\n/m)
  expect(body, 'the relabel step has no literal run block').toBeDefined()
  const script = body!.split('\n').map((line) => line.slice(10)).join('\n')
  expect(script, 'the relabel script grew a workflow expression this test does not fill in').not.toContain('${{')
  return script
}

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'haelan-relabel-'))
  dirs.push(dir)
  return dir
}
afterAll(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

let repo: string
/** The commit that brought the app to 0.14.0. One later commit edits the same file. */
let releaseCommit: string

beforeAll(() => {
  repo = tempDir()
  const git = (...args: string[]) => execFileSync(
    'git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' },
  ).trim()
  const commit = (message: string, content: object) => {
    writeFileSync(join(repo, 'apps/android/package.json'), `${JSON.stringify(content, null, 2)}\n`)
    git('add', '.')
    git('commit', '-qm', message)
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q')
  mkdirSync(join(repo, 'apps/android'), { recursive: true })
  commit('chore(master): release android 0.13.0', { name: 'android', version: '0.13.0' })
  releaseCommit = commit('chore(master): release android 0.14.0', { name: 'android', version: '0.14.0' })
  commit('feat(android): a script', { name: 'android', version: '0.14.0', scripts: {} })
}, 30_000)

interface Pull { number: number, title: string, labels: { name: string }[] }
const pull = (labels: string[], title = 'chore(master): release android 0.14.0', number = 593): Pull =>
  ({ number, title, labels: labels.map((name) => ({ name })) })

interface Answers {
  /** What GitHub says of the release's commit, one answer a try and the last one from then on. Null is a failed call. */
  pulls: (Pull[] | null)[]
  /** How many edits fail before one works. */
  editsFail?: number
  tries?: number
}

/** Runs the step. `sleep` only counts, so waiting costs the test nothing. */
async function relabel({ pulls, editsFail = 0, tries = 3 }: Answers) {
  const dir = tempDir()
  pulls.forEach((answer, i) => { if (answer !== null) writeFileSync(join(dir, `answer-${i}`), JSON.stringify(answer)) })
  writeFileSync(join(dir, 'step.sh'), relabelScript())
  writeFileSync(join(dir, 'harness.sh'), `
    HERE=$(pwd)
    waits=0
    edits=0
    trap 'echo "waited $waits times"' EXIT
    sleep() { waits=$((waits + 1)); }
    gh() {
      case "$*" in
        "api repos/o/r/commits/$RELEASE_COMMIT/pulls")
          local at=$waits
          [ "$at" -le "$LAST" ] || at=$LAST
          cat "$HERE/answer-$at" 2>/dev/null || { echo "gh: Bad Gateway (HTTP 502)" >&2; return 1; } ;;
        "pr edit "*)
          edits=$((edits + 1))
          [ "$edits" -gt "$EDITS_FAIL" ] || { echo "edit failed" >&2; return 1; }
          echo "EDIT $*" ;;
        *) echo "unexpected gh call: $*" >&2; return 1 ;;
      esac
    }
    cd "$REPO_DIR"
    . "$HERE/step.sh"
  `)
  const child = spawn(bash(), ['-e', 'harness.sh'], {
    cwd: dir,
    env: {
      ...process.env,
      REPO: 'o/r', VERSION: '0.14.0', TRIES: String(tries), WAIT_SECONDS: '10',
      REPO_DIR: repo.replaceAll('\\', '/'), RELEASE_COMMIT: releaseCommit, LAST: String(pulls.length - 1), EDITS_FAIL: String(editsFail),
    },
  })
  let log = ''
  child.stdout.on('data', (chunk) => { log += chunk })
  child.stderr.on('data', (chunk) => { log += chunk })
  // Rejects when bash does not start, without which these tests mean nothing.
  const status = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  return { status, log, edits: log.match(/^EDIT .*$/gm) ?? [], waits: Number(/^waited (\d+) times$/m.exec(log)?.[1]) }
}

const EDIT = `EDIT pr edit 593 --repo o/r --add-label ${TAGGED} --remove-label ${PENDING}`

describe.concurrent('the relabel of a merged Android release', () => {
  beforeEach(needsBash)

  it('marks the pending release pull request tagged', async () => {
    expect(await relabel({ pulls: [[pull([PENDING])]] })).toMatchObject({ status: 0, edits: [EDIT], waits: 0 })
  })

  it('looks again when GitHub does not know the pull request yet', async () => {
    expect(await relabel({ pulls: [[], [], [pull([PENDING])]] })).toMatchObject({ status: 0, edits: [EDIT], waits: 2 })
  })

  it('looks again after a call that fails', async () => {
    expect(await relabel({ pulls: [null, [pull([PENDING])]] })).toMatchObject({ status: 0, edits: [EDIT], waits: 1 })
    expect(await relabel({ pulls: [[pull([PENDING])]], editsFail: 1 })).toMatchObject({ status: 0, edits: [EDIT], waits: 1 })
  })

  // A re-run, and any later edit of the same file: the repository above has one.
  it('does nothing when the pull request is already tagged', async () => {
    const { status, edits, waits, log } = await relabel({ pulls: [[pull([TAGGED])]] })
    expect({ status, edits, waits }).toEqual({ status: 0, edits: [], waits: 0 })
    expect(log).not.toContain('::error::')
  })

  it('takes a pull request with both labels for pending, as release-please does', async () => {
    expect(await relabel({ pulls: [[pull([TAGGED, PENDING])]] })).toMatchObject({ status: 0, edits: [EDIT] })
  })

  it.each<[string, Pull[] | null]>([
    ['no pull request', []],
    ['only a pull request that is not the release', [pull([PENDING], 'feat(android): prepare for 0.14.0', 600)]],
    ['the release without either label', [pull([])]],
    ['nothing but errors', null],
  ])('fails the job when it keeps finding %s', async (_, answer) => {
    const { status, edits, waits, log } = await relabel({ pulls: [answer] })
    expect({ status, edits, waits }).toEqual({ status: 1, edits: [], waits: 2 })
    expect(log).toMatch(/^::error::.*0\.14\.0/m)
  })

  it('fails the job when the label cannot be changed', async () => {
    const { status, log } = await relabel({ pulls: [[pull([PENDING])]], editsFail: 99 })
    expect(status).toBe(1)
    expect(log).toMatch(/^::error::/m)
  })
})

describe('the relabel step in android-tag.yml', () => {
  const minutes = (text: string) => {
    const number = (name: string) => Number(new RegExp(`^ {10}${name}: (\\d+)$`, 'm').exec(text)?.[1])
    return number('TRIES') * number('WAIT_SECONDS') / 60
  }

  it('keeps looking for a minute or two, and stops before release.yml stops waiting for it', () => {
    const own = minutes(step(yaml, RELABEL))
    expect(own).toBeGreaterThanOrEqual(1)
    expect(own).toBeLessThanOrEqual(2)
    expect(own).toBeLessThan(minutes(step(releaseYaml, 'Wait for the tags release-please does not create')))
  })

  // It can fail the job, and a missing tag means no APK.
  it('comes after the tag', () => {
    expect(yaml.indexOf(`- name: ${RELABEL}\n`)).toBeGreaterThan(yaml.indexOf('- name: Tag it, unless that tag is already there\n'))
  })
})
