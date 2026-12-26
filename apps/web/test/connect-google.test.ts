// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { addressMismatch } from '../src/auth/ConnectGoogle.js'
import { join } from 'node:path'

// Before consent, not after: redirect_uri_mismatch arrives once access has already been granted.
describe('whether Google can send this browser back', () => {
  it('compares origins, so a slash or a path at the end makes no difference', () => {
    expect(addressMismatch(window.location.origin)).toBe(false)
    expect(addressMismatch(`${window.location.origin}/`)).toBe(false)
    expect(addressMismatch(`${window.location.origin}/nas`)).toBe(false)
  })

  it('says no for another address, and for one that cannot be read', () => {
    expect(addressMismatch('http://some-other-host:4235')).toBe(true)
    expect(addressMismatch('not a url')).toBe(true)
  })
})

// A phone-only member would read it seconds after choosing not to connect Google.
it('does not invite anyone to connect Google on the Dashboard', () => {
  expect(readFileSync(join(import.meta.dirname, '../src/pages/Dashboard.tsx'), 'utf8')).not.toContain('ConnectGoogle')
})
