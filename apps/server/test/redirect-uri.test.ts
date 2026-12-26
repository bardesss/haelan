import { describe, it, expect } from 'vitest'
import { addressFor, candidateFor, consentPathFor, redirectUriFor } from '../src/oauth/redirectUri.ts'

describe('redirect URI candidates', () => {
  it('accepts a Tailscale name and assumes https for a bare hostname', () => {
    expect(candidateFor('box.tail1234.ts.net')).toMatchObject({
      uri: 'https://box.tail1234.ts.net/oauth/callback', registrable: true,
    })
  })

  it('rejects a private IP and quotes the rule, because the console rejects it too', () => {
    const candidate = candidateFor('192.168.178.82')
    expect(candidate.registrable).toBe(false)
    expect(candidate.reason).toContain('Hosts cannot be raw IP addresses')
  })

  it('rejects plain http on a non loopback host', () => {
    const candidate = candidateFor('http://box.example.com')
    expect(candidate.registrable).toBe(false)
    expect(candidate.reason).toContain('must use the HTTPS scheme')
  })

  it('rejects a .local name, which fails the public suffix rule', () => {
    expect(candidateFor('haelan.local').registrable).toBe(false)
  })

  it('accepts loopback over plain http, which is the documented exemption', () => {
    expect(candidateFor('http://localhost:4235').registrable).toBe(true)
    expect(candidateFor('http://127.0.0.1:4235').registrable).toBe(true)
  })

  it('never emits a placeholder, whatever it was handed', () => {
    for (const input of ['192.168.178.82', 'haelan.local', 'box.tail1234.ts.net', '', 'not a url']) {
      expect(candidateFor(input).uri).not.toMatch(/[<>]/)
    }
  })

  it('derives the callback from a stored base URL without doubling the slash', () => {
    expect(redirectUriFor('http://localhost:4235')).toBe('http://localhost:4235/oauth/callback')
    expect(redirectUriFor('http://localhost:4235/')).toBe('http://localhost:4235/oauth/callback')
  })
})

describe('why an address is refused, in one word', () => {
  it.each([
    ['', 'address_unusable'],
    ['http://', 'address_unusable'],
    ['ftp://haelan.example.com', 'address_scheme'],
    ['robin@haelan.example.com', 'address_has_login'],
    ['http://192.168.1.20:4235', 'address_is_ip'],
    ['http://haelan.example.com', 'address_needs_https'],
    ['haelan.local', 'address_not_public'],
    ['https://haelan.example.com', undefined],
  ])('%s: %s', (input, code) => {
    expect(addressFor(input).code).toBe(code)
  })
})

describe('the consent path of an address', () => {
  it('follows from the host alone', () => {
    for (const origin of ['http://localhost:4235', 'http://127.0.0.1:4392', 'http://[::1]:4235']) {
      expect(consentPathFor(origin), origin).toBe('localhost')
    }
    expect(consentPathFor('https://box.tail1234.ts.net')).toBe('tailscale')
    for (const origin of ['https://haelan.example.com', 'http://192.168.1.20:4235', 'https://ts.net.example.com', 'https://localhost.example.com']) {
      expect(consentPathFor(origin), origin).toBe('proxy')
    }
  })
})

describe('an address somebody typed or sent', () => {
  it('has no origin when it names another scheme, and says so', () => {
    for (const input of ['ftp://haelan.example.com', 'ftp:/haelan.example.com', 'mailto:robin@haelan.example.com', 'javascript:alert(1)']) {
      expect(addressFor(input), input).toMatchObject({ origin: '', uri: '', registrable: false, reason: expect.stringContaining('http') })
    }
  })

  it('has no origin when a name or password stands before the host', () => {
    for (const input of ['mailto:5@haelan.example.com', 'robin@haelan.example.com', 'https://robin:1234@haelan.example.com']) {
      expect(addressFor(input), input).toMatchObject({ origin: '', uri: '', registrable: false, reason: expect.any(String) })
    }
  })

  it('still reads a host with a port as a host', () => {
    expect(addressFor('homelab.example.com:8443').origin).toBe('https://homelab.example.com:8443')
    expect(addressFor('HTTP://localhost:4235/').origin).toBe('http://localhost:4235')
  })
})
