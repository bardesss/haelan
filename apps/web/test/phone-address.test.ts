import { describe, expect, it } from 'vitest'
import { phoneAddress } from '../src/data/phoneAddress.js'

describe('the address to enter on the phone', () => {
  it.each([
    ['the stored one', 'https://haelan.example.com', 'http://192.168.1.20:4235', 'https://haelan.example.com'],
    ['the address bar when the stored one is localhost', 'http://localhost:4235', 'http://192.168.1.20:4235', 'http://192.168.1.20:4235'],
    ['none when both mean this machine', 'http://localhost:4235', 'http://127.0.0.1:4235', null],
    ['none on IPv6 loopback with nothing stored', null, 'http://[::1]:4235', null],
    ['none on another loopback number or a name under localhost', 'http://127.0.0.2:4235', 'http://haelan.localhost:4235', null],
    ['none where the server listens on every address', 'http://0.0.0.0:4235', 'http://[::]:4235', null],
    ['the address bar when the stored one is not an address', 'nonsense', 'https://haelan.example.com', 'https://haelan.example.com'],
    ['the address bar when the stored one lacks http', 'localhost:4235', 'http://192.168.1.20:4235', 'http://192.168.1.20:4235'],
    ['a name that only starts like localhost', 'https://localhost.example.com', 'http://localhost:4235', 'https://localhost.example.com'],
  ])('is %s', (_name, stored, current, expected) => {
    expect(phoneAddress(stored, current)).toBe(expected)
  })
})
