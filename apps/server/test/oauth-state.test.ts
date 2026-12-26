import { describe, it, expect } from 'vitest'
import { randomBytes } from 'node:crypto'
import { ConsumedStates, signState, verifyState, STATE_TTL_MS } from '../src/oauth/state.ts'

const key = randomBytes(32)

describe('the state parameter', () => {
  it('round trips the person it was issued for', () => {
    const token = signState(key, { personId: 'p1', issuedAtMs: 1000 })
    expect(verifyState(key, token, 2000)).toEqual({ personId: 'p1', issuedAtMs: 1000 })
  })

  it('rejects a token signed with a different key', () => {
    const token = signState(randomBytes(32), { personId: 'p1', issuedAtMs: 1000 })
    expect(verifyState(key, token, 2000)).toBeNull()
  })

  it('rejects a tampered payload, which is the whole reason it is signed', () => {
    const token = signState(key, { personId: 'p1', issuedAtMs: 1000 })
    const [payload, signature] = token.split('.')
    const swapped = `${Buffer.from(JSON.stringify({ personId: 'p2', issuedAtMs: 1000 })).toString('base64url')}.${signature}`
    expect(payload).not.toBe('')
    expect(verifyState(key, swapped, 2000)).toBeNull()
  })

  it('rejects a token past its lifetime, so an old consent link cannot be replayed', () => {
    const token = signState(key, { personId: 'p1', issuedAtMs: 1000 })
    expect(verifyState(key, token, 1000 + STATE_TTL_MS + 1)).toBeNull()
  })

  it('rejects garbage without throwing, because this value arrives from the open internet', () => {
    for (const junk of ['', '.', 'a.b', 'not-base64!.x', 'a'.repeat(5000)]) {
      expect(verifyState(key, junk, 1000)).toBeNull()
    }
  })
  it('spends a state once', () => {
    const states = new ConsumedStates()
    const token = signState(key, { personId: 'p1', issuedAtMs: 1000 })
    expect(states.consume(token, 1000, 2000)).toBe(true)
    expect(states.consume(token, 1000, 3000)).toBe(false)
  })

  it('forgets a state once it is too old to verify', () => {
    const states = new ConsumedStates()
    const token = signState(key, { personId: 'p1', issuedAtMs: 1000 })
    states.consume(token, 1000, 2000)
    states.consume(signState(key, { personId: 'p2', issuedAtMs: 1000 + STATE_TTL_MS + 5 }), 1000 + STATE_TTL_MS + 5, 1000 + STATE_TTL_MS + 5)
    expect(states.consume(token, 1000, 1000 + STATE_TTL_MS + 5)).toBe(true)
  })
})

describe('where the person started, inside the state', () => {
  it('comes back as it was signed', () => {
    const token = signState(key, { personId: 'p1', issuedAtMs: 1000, from: 'setup' })
    expect(verifyState(key, token, 2000)).toEqual({ personId: 'p1', issuedAtMs: 1000, from: 'setup' })
  })

  it('is dropped when it is anything but setup, and the rest still counts', () => {
    for (const from of ['elsewhere', '//evil.invalid', '', 1, null, ['setup']]) {
      const token = signState(key, { personId: 'p1', issuedAtMs: 1000, from } as never)
      expect(verifyState(key, token, 2000), String(from)).toEqual({ personId: 'p1', issuedAtMs: 1000 })
    }
  })

  it('cannot be added or changed after signing', () => {
    const signature = signState(key, { personId: 'p1', issuedAtMs: 1000 }).split('.')[1]
    const altered = Buffer.from(JSON.stringify({ personId: 'p1', issuedAtMs: 1000, from: 'setup' })).toString('base64url')
    expect(verifyState(key, `${altered}.${signature}`, 2000)).toBeNull()
  })
})
