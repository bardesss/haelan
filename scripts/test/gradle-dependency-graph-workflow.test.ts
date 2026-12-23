import { readdirSync, readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

// GitHub raises Dependabot alerts for Gradle only from a submitted dependency graph, and submitting
// one takes contents: write, which is also the permission to push to this repository. It was allowed
// for one job on master and nothing wider. These assertions are that agreement.
//
// Read as lines rather than parsed, for the reason pages-workflow.test.ts gives. Comments are
// dropped first, so prose about a permission can neither satisfy nor break an assertion about one.
const WORKFLOW_DIR = new URL('../../.github/workflows/', import.meta.url)
const NAME = 'gradle-dependency-graph.yml'
const read = (name: string): string => readFileSync(new URL(name, WORKFLOW_DIR), 'utf8')
  .replace(/\r\n/g, '\n').split('\n').filter((line) => !/^\s*#/.test(line)).join('\n')

const MASTER_ONLY = "if: github.repository == 'bardesss/haelan' && github.ref == 'refs/heads/master'"

/** The lines nested under the first line that matches, or '' when nothing does. */
const block = (text: string, header: RegExp): string => {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => header.test(line))
  if (start === -1) return ''
  const indent = lines[start].search(/\S/)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.trim() !== '' && line.search(/\S/) <= indent)
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trimEnd()
}
const jobs = (text: string): string[] =>
  [...block(text, /^jobs:/).matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1])
const job = (text: string, name: string): string => block(block(text, /^jobs:/), new RegExp(`^ {2}${name}:`))

describe('the Gradle dependency graph workflow', () => {
  it('starts on a push to master or by hand, and on nothing else', () => {
    const on = block(read(NAME), /^on:/)
    expect([...on.matchAll(/^ {2}(\S+):/gm)].map((m) => m[1])).toEqual(['push', 'workflow_dispatch'])
    expect(on).toMatch(/^ {4}branches: \[master\]$/m)
  })

  it('refuses a fork and any other branch in every job', () => {
    // A dispatch can name any branch, and a fork has a master of its own.
    const text = read(NAME)
    expect(jobs(text)).toEqual(['generate', 'submit'])
    for (const name of jobs(text)) {
      expect(job(text, name).split('\n').map((line) => line.trim()), name).toContain(MASTER_ONLY)
    }
  })

  it('gives contents: write to the submit job and nothing more', () => {
    const text = read(NAME)
    expect(block(text, /^permissions:/)).toBe('  contents: read')
    expect(block(job(text, 'submit'), /^ {4}permissions:/)).toBe('      contents: write')
    expect(job(text, 'generate')).not.toContain('permissions:')
    expect(text.match(/\bwrite\b/g)).toHaveLength(1)
  })

  it('runs no build code beside the write permission', () => {
    // Gradle plugins and build scripts are code from outside this repository, and a step inherits
    // the action's inputs, the token among them.
    const submit = job(read(NAME), 'submit')
    expect(submit).toMatch(/^ {4}needs: generate$/m)
    expect(submit).toContain('dependency-graph: download-and-submit')
    expect(submit.match(/uses:/g)).toHaveLength(1)
    expect(submit).not.toContain('run:')
    expect(submit).not.toContain('actions/checkout')
  })

  it('generates the graph without submitting it or keeping a token', () => {
    const generate = job(read(NAME), 'generate')
    expect(generate).toContain('dependency-graph: generate-and-upload')
    expect(generate).toContain('persist-credentials: false')
    expect(generate).toContain('cache-disabled: true')
  })

  it('uses no secret', () => {
    expect(read(NAME)).not.toMatch(/secrets\b/)
  })
})

describe('contents: write across the workflows', () => {
  it('is held only where it was agreed to', () => {
    // A new entry here is a permissions decision for the owner, not a list to extend in passing.
    const holders = readdirSync(WORKFLOW_DIR).filter((name) => /\.ya?ml$/.test(name)).flatMap((name) => {
      const text = read(name)
      const writes = (perms: string): boolean => /contents:\s*['"]?write/.test(perms) || perms.includes('write-all')
      const inline = (scope: string, indent: string): string =>
        scope.split('\n').find((line) => line.startsWith(`${indent}permissions:`)) ?? ''
      const at = (scope: string, indent: string): boolean =>
        writes(inline(scope, indent) + '\n' + block(scope, new RegExp(`^${indent}permissions:`)))
      return [
        ...(at(text, '') ? [`${name} (every job)`] : []),
        ...jobs(text).filter((id) => at(job(text, id), '    ')).map((id) => `${name} ${id}`),
      ]
    })
    expect(holders.sort()).toEqual([
      'android-release.yml release',
      'android-tag.yml (every job)',
      'gradle-dependency-graph.yml submit',
      'release.yml publish',
      'release.yml release-please',
    ])
  })
})
