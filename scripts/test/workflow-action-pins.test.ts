import { readdirSync, readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

const root = new URL('../../', import.meta.url)
const WORKFLOWS = readdirSync(new URL('.github/workflows/', root))
  .filter((name) => name.endsWith('.yml'))
  .map((name) => `.github/workflows/${name}`)
describe('every workflow runs pinned actions', () => {
  it('finds the workflow files', () => {
    expect(WORKFLOWS.length).toBeGreaterThan(0)
  })
  it.each(WORKFLOWS)('%s pins every action to a commit', (path) => {
    const text = readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n')
    const uses = [...text.matchAll(/^\s+(?:- )?uses: (\S+)@(\S+)(.*)$/gm)]
    const mentions = text.split('\n').filter((line) => line.includes('uses:')).length
    expect(uses.length, `${path}: a uses: line did not parse`).toBe(mentions)
    for (const [line, action, ref, rest] of uses) {
      expect(ref, `${path}: '${line.trim()}' is pinned to a movable ref. Resolve it with `
        + `gh api repos/<owner>/<repo>/commits/${ref} --jq .sha and write ${action}@<sha> # ${ref}.`)
        .toMatch(/^[0-9a-f]{40}$/)
      expect(rest, `${path}: '${line.trim()}' needs a '# vN' comment so Dependabot and a reader know the version`)
        .toMatch(/^ # v\d+(\.\d+)*$/)
    }
  })
  it('keeps Dependabot updating those pins', () => {
    const dependabot = readFileSync(new URL('.github/dependabot.yml', root), 'utf8')
    expect(dependabot).toContain('package-ecosystem: github-actions')
  })
})

describe('the image builds on a pinned base', () => {
  it('uses one tag and digest in every stage', () => {
    const dockerfile = readFileSync(new URL('Dockerfile', root), 'utf8').replace(/\r\n/g, '\n')
    const bases = [...dockerfile.matchAll(/^FROM (\S+)/gm)].map((m) => m[1])
    expect(bases).toHaveLength(3)
    expect(new Set(bases).size, `the stages disagree: ${bases.join(', ')}`).toBe(1)
    expect(bases[0]).toMatch(/^node:\d+-alpine@sha256:[0-9a-f]{64}$/)
  })

  it('builds the openGym adapter on the same one', () => {
    const baseOf = (path: string) => /^FROM (\S+)/m.exec(readFileSync(new URL(path, root), 'utf8'))?.[1]
    expect(baseOf('adapters/opengym/Dockerfile')).toBe(baseOf('Dockerfile'))
  })

  it('keeps Dependabot updating that pin', () => {
    const dependabot = readFileSync(new URL('.github/dependabot.yml', root), 'utf8')
    expect(dependabot).toContain('package-ecosystem: docker')
    expect(dependabot).toContain("directories: ['/', '/adapters/opengym']")
  })
})
