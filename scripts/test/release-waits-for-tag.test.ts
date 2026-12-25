import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { describe, it, expect, afterAll, beforeEach } from 'vitest'
import { bash, needsBash } from './bash.ts'

// Merging an Android release pull request starts release.yml and android-tag.yml on the same push.
// For android-v0.12.1, release-please listed the tags at 15:58:08 and the tag was created at
// 15:58:09. It found no previous release for apps/android, took the whole history as unreleased,
// and opened a release pull request for Android 2.0.0 with 75 old commits (#557).
//
// release.yml now waits for the other workflow in between its two release-please passes. This file
// runs that step's real shell against a fake `gh`, the way android-release-steps.test.ts does.
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const yaml = read('.github/workflows/release.yml')
const configText = read('release-please-config.json')
const manifestText = read('.release-please-manifest.json')
const manifest = JSON.parse(manifestText) as Record<string, string>
const config = JSON.parse(configText) as {
  packages: Record<string, { component?: string, 'skip-github-release'?: boolean, 'include-component-in-tag'?: boolean }>
}

const WAIT = 'Wait for the tags release-please does not create'
const CUT = 'Cut the release'
const PROPOSE = 'Open or refresh the release pull request'

/** One step of the workflow, from its name up to the next step or job. */
function step(label: string): string {
  const lines = yaml.split('\n')
  const start = lines.findIndex((line) => line === `      - name: ${label}`)
  expect(start, `step "${label}" is missing`).toBeGreaterThan(-1)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => /^ {2}\S/.test(line) || /^ {6}(- |#)/.test(line))
  return rest.slice(0, end === -1 ? undefined : end).join('\n')
}

function waitScript(): string {
  const [, body] = step(WAIT).split(/^ {8}run: \|\n/m)
  expect(body, 'the wait step has no literal run block').toBeDefined()
  const script = body.split('\n').map((line) => line.slice(10)).join('\n')
  expect(script, 'the wait script grew a workflow expression this test does not fill in').not.toContain('${{')
  return script
}

const dirs: string[] = []
// After all of them: the cases run side by side, so a per-test cleanup would take a neighbour's.
afterAll(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

interface Repository {
  config?: string
  manifest?: string
  /** Tags that exist, each with the number of waits after which it appears. */
  tags?: Record<string, number>
  /** Closed pull requests carrying `autorelease: pending`. */
  pending?: { number: number, merged: boolean }[]
  /** The labels on the pull request each tag's commit came from. No entry: GitHub names none. */
  pulls?: Record<string, { number: number, labels: string[] }>
  /** The call that looks those up fails. */
  pullsDown?: boolean
  /** The number of waits after which `autorelease: pending` is gone, from the list and from those. */
  relabelledAfter?: number
  /** The API answers nothing at all. */
  down?: boolean
  /** How often the step may look. One is enough wherever the number is not the point, and every
   *  try starts processes, which is what makes these tests slow on Windows. */
  tries?: number
}

/** Runs the step. `sleep` only counts, so waiting costs the test nothing, and the count is the
 *  clock the fake repository changes by. */
async function runWait(repo: Repository) {
  const dir = mkdtempSync(join(tmpdir(), 'haelan-tag-wait-'))
  dirs.push(dir)
  const issues = (repo.pending ?? []).map(({ number, merged }) => (
    { number, pull_request: { merged_at: merged ? '2026-12-23T15:57:44Z' : null } }
  ))
  writeFileSync(join(dir, 'tags'), Object.entries(repo.tags ?? {}).map(([tag, after]) => `${tag} ${after}\n`).join(''))
  for (const [tag, { number, labels }] of Object.entries(repo.pulls ?? {})) {
    const answer = (names: string[]) => JSON.stringify([{ number, labels: names.map((name) => ({ name })) }])
    writeFileSync(join(dir, `pulls-${tag}`), answer(labels))
    writeFileSync(join(dir, `pulls-${tag}-later`), answer(labels.map((name) => name.replace('pending', 'tagged'))))
  }
  writeFileSync(join(dir, 'step.sh'), waitScript())
  writeFileSync(join(dir, 'harness.sh'), `
    waits=0
    trap 'echo "waited $waits times"' EXIT
    sleep() { waits=$((waits + 1)); }
    gh() {
      [ "$DOWN" = "" ] || { echo "gh: Bad Gateway (HTTP 502)" >&2; return 1; }
      local name after
      case "$*" in
        *"repos/o/r/contents/release-please-config.json?ref=master"*) echo "$FAKE_CONFIG" ;;
        *"repos/o/r/contents/.release-please-manifest.json?ref=master"*) echo "$FAKE_MANIFEST" ;;
        *"repos/o/r/issues?labels=autorelease:%20pending&state=closed"*)
          if [ "$waits" -ge "$RELABELLED_AFTER" ]; then echo '[]'; else echo "$FAKE_ISSUES"; fi ;;
        "api repos/o/r/commits/"*"/pulls")
          [ "$PULLS_DOWN" = "" ] || { echo "gh: Bad Gateway (HTTP 502)" >&2; return 1; }
          name=\${2#repos/o/r/commits/}; name=pulls-\${name%/pulls}
          [ "$waits" -lt "$RELABELLED_AFTER" ] || name=$name-later
          if [ -e "$name" ]; then cat "$name"; else echo '[]'; fi ;;
        *"repos/o/r/git/ref/tags/"*)
          while read -r name after; do
            case "$*" in *"/git/ref/tags/$name") [ "$waits" -lt "$after" ] || return 0 ;; esac
          done < tags
          echo "gh: Not Found (HTTP 404)" >&2; return 1 ;;
        *) echo "unexpected gh call: $*" >&2; return 1 ;;
      esac
    }
    . ./step.sh
  `)
  const child = spawn(bash(), ['-e', 'harness.sh'], {
    cwd: dir,
    env: {
      ...process.env,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_REF_NAME: 'master',
      GITHUB_OUTPUT: 'output',
      TRIES: String(repo.tries ?? 1),
      WAIT_SECONDS: '10',
      RELABELLED_AFTER: String(repo.relabelledAfter ?? 999),
      DOWN: repo.down ? 'yes' : '',
      PULLS_DOWN: repo.pullsDown ? 'yes' : '',
      FAKE_CONFIG: repo.config ?? configText,
      FAKE_MANIFEST: repo.manifest ?? manifestText,
      FAKE_ISSUES: JSON.stringify(issues),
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
  const outputs = join(dir, 'output')
  return {
    status,
    log,
    ready: existsSync(outputs) && readFileSync(outputs, 'utf8').includes('ready=true'),
    waits: Number(/^waited (\d+) times$/m.exec(log)?.[1]),
  }
}

// Read from the real config, so a second package with skip-github-release is waited for as well.
const expectedTags = Object.entries(config.packages)
  .filter(([, pkg]) => pkg['skip-github-release'] === true)
  .map(([path, pkg]) => `${pkg['include-component-in-tag'] === false ? '' : `${pkg.component}-`}v${manifest[path]}`)
const present = Object.fromEntries(expectedTags.map((tag) => [tag, 0]))

describe.concurrent('the wait for tags release-please does not create', () => {
  beforeEach(needsBash)

  it('goes on at once when every tag is there', async () => {
    expect(await runWait({ tags: present })).toMatchObject({ status: 0, ready: true, waits: 0 })
  })

  it.each(expectedTags)('waits until %s appears', async (tag) => {
    expect(await runWait({ tags: { ...present, [tag]: 2 }, tries: 4 })).toMatchObject({ status: 0, ready: true, waits: 2 })
  })

  // Exit 0 matters as much as the missing output: `publish` needs this job, and a haelan release
  // cut in the same run would stay an unpublished draft if the job failed here.
  it.each(expectedTags)('gives up on %s without failing the job', async (tag) => {
    const { status, ready, waits, log } = await runWait({ tags: { ...present, [tag]: 999 }, tries: 3 })
    expect({ status, ready }).toEqual({ status: 0, ready: false })
    expect(waits).toBe(2)
    expect(log).toMatch(new RegExp(`^::error::.*${tag.replaceAll('.', '\\.')}`, 'm'))
  })

  it('names the tag from the config, and leaves out packages release-please releases itself', async () => {
    const custom = {
      config: JSON.stringify({ packages: {
        '.': { component: 'server' },
        'apps/one': { component: 'one', 'skip-github-release': true },
        'apps/two': { component: 'two', 'skip-github-release': true, 'include-component-in-tag': false },
      } }),
      manifest: JSON.stringify({ '.': '9.9.9', 'apps/one': '1.0.0', 'apps/two': '2.0.0' }),
    }
    expect(await runWait({ ...custom, tags: { 'one-v1.0.0': 0, 'v2.0.0': 0 } })).toMatchObject({ ready: true, waits: 0 })
    const { ready, log } = await runWait({ ...custom, tags: { 'one-v1.0.0': 0 } })
    expect(ready).toBe(false)
    expect(log).toMatch(/^::error::.*v2\.0\.0/m)
  })

  it('does not go on when a package has no version or no component to build a tag from', async () => {
    const packages = { 'apps/one': { 'skip-github-release': true } }
    expect(await runWait({ config: JSON.stringify({ packages }), manifest: '{"apps/one":"1.0.0"}' }))
      .toMatchObject({ status: 0, ready: false })
    expect(await runWait({ manifest: '{}' })).toMatchObject({ status: 0, ready: false })
  })

  it('does not take an API that answers nothing for a tag that is there', async () => {
    const { status, ready, log } = await runWait({ tags: present, down: true })
    expect({ status, ready }).toEqual({ status: 0, ready: false })
    expect(log).toMatch(/^::error::/m)
  })

  // android-tag.yml changes the label a few seconds after it pushes the tag, and release-please
  // proposes nothing at all while a merged release pull request is still pending.
  it('waits until a merged release pull request is no longer pending', async () => {
    expect(await runWait({ tags: present, pending: [{ number: 547, merged: true }], relabelledAfter: 1, tries: 2 }))
      .toMatchObject({ status: 0, ready: true, waits: 1 })
  })

  it('names the pull request that stays pending', async () => {
    const { status, ready, log } = await runWait({ tags: present, pending: [{ number: 547, merged: true }] })
    expect({ status, ready }).toEqual({ status: 0, ready: false })
    expect(log).toMatch(/^::error::.*#547/m)
  })

  // For android 0.14.0 a list of merged pull requests was still without #593, 16 seconds after the merge.
  it('waits for the pull request of a tag that the list leaves out', async () => {
    const pulls = { [expectedTags[0]!]: { number: 593, labels: ['autorelease: pending'] } }
    expect(await runWait({ tags: present, pulls, relabelledAfter: 1, tries: 2 })).toMatchObject({ status: 0, ready: true, waits: 1 })
    const { status, ready, log } = await runWait({ tags: present, pulls })
    expect({ status, ready }).toEqual({ status: 0, ready: false })
    expect(log).toMatch(/^::error::.*#593/m)
  })

  it('names a pull request once when both answers have it', async () => {
    const { log } = await runWait({
      tags: present, pending: [{ number: 593, merged: true }], pulls: { [expectedTags[0]!]: { number: 593, labels: ['autorelease: pending'] } },
    })
    expect(/^::error::.*$/m.exec(log)?.[0].match(/#593/g)).toHaveLength(1)
  })

  // Neither changes by waiting, so waiting would hold back every release pull request from then on.
  // release-please itself stops only on `autorelease: pending`.
  it('goes on for a tag without a release pull request, and for one without either label', async () => {
    expect(await runWait({ tags: present, pulls: {} })).toMatchObject({ ready: true, waits: 0 })
    expect(await runWait({ tags: present, pulls: { [expectedTags[0]!]: { number: 319, labels: [] } } })).toMatchObject({ ready: true, waits: 0 })
  })

  it('does not take a failed look at the pull request for one that is done', async () => {
    const { status, ready } = await runWait({ tags: present, pullsDown: true })
    expect({ status, ready }).toEqual({ status: 0, ready: false })
  })

  // A release pull request closed without merging keeps the label for good. #556 is one.
  it('ignores a pending pull request that was closed without merging', async () => {
    expect(await runWait({ tags: present, pending: [{ number: 556, merged: false }] }))
      .toMatchObject({ ready: true, waits: 0 })
  })
})

describe('the wait step in release.yml', () => {
  it('has a tag to wait for', () => {
    expect(expectedTags.length, 'no package sets skip-github-release; is the wait still needed?').toBeGreaterThan(0)
    expect(expectedTags).toContain(`android-v${manifest['apps/android']}`)
  })

  it('sits between cutting the release and proposing the next one', () => {
    const at = (label: string) => yaml.indexOf(`- name: ${label}\n`)
    expect(at(CUT)).toBeGreaterThan(-1)
    expect(at(WAIT)).toBeGreaterThan(at(CUT))
    expect(at(PROPOSE)).toBeGreaterThan(at(WAIT))
  })

  it('is what decides whether release pull requests are proposed', () => {
    expect(step(WAIT)).toMatch(/^ {8}id: tags$/m)
    expect(step(PROPOSE)).toMatch(/^ {8}if: steps\.tags\.outputs\.ready == 'true'$/m)
    // Cutting a haelan release must not depend on an Android tag.
    expect(step(CUT)).not.toMatch(/^ {8}if:/m)
  })

  it('cannot fail the job', () => {
    expect(step(WAIT)).toMatch(/^ {8}continue-on-error: true$/m)
  })

  it('gives up after a few minutes', () => {
    const number = (name: string) => Number(new RegExp(`^ {10}${name}: (\\d+)$`, 'm').exec(step(WAIT))?.[1])
    const minutes = number('TRIES') * number('WAIT_SECONDS') / 60
    expect(minutes).toBeGreaterThanOrEqual(2)
    expect(minutes).toBeLessThanOrEqual(5)
  })
})
