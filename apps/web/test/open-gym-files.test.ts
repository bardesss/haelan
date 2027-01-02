import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { adapterAddress, composeFile, envFile } from '../src/pages/settings/openGymFiles.js'
import { readConfig } from '../../../adapters/opengym/src/config.ts'

const README = readFileSync(new URL('../../../adapters/opengym/README.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n')

describe('the files for the openGym adapter', () => {
  it('is the compose file of the README', () => {
    const block = /```yaml\n([\s\S]*?) *```/.exec(README)![1]!.replaceAll(/^ {3}/gm, '')
    expect(composeFile({
      openGymUrl: 'https://gym.example.com', haelanUrl: 'https://haelan.example.com', timeZone: 'Europe/Amsterdam',
    })).toBe(block)
  })

  it('names the tokens as the compose file reads them, with room for the one of openGym', () => {
    expect(envFile('hcon_x')).toBe('OPENGYM_TOKEN=\nHAELAN_TOKEN=hcon_x\n')
  })

  it('writes a dollar sign as Compose reads one', () => {
    expect(composeFile({ openGymUrl: 'https://gym.example.com/$a', haelanUrl: 'https://h.example.com', timeZone: 'UTC' }))
      .toContain('OPENGYM_URL: https://gym.example.com/$$a\n')
  })

  it.each([
    ['https://gym.example.com', 'https://gym.example.com'],
    [' http://192.168.1.5:8080/ ', 'http://192.168.1.5:8080'],
    ['https://example.com/gym//', 'https://example.com/gym'],
    ['gym.example.com', null], ['', null], ['ftp://gym.example.com', null], ['https://', null],
    ['https://me:secret@gym.example.com', null], ['https://gym.example.com/?a=1', null], ['https://gym.example.com/#/home', null],
    ['https://gym.example.com\nHAELAN_URL: x', null],
  ])('takes an address as the adapter does: %j', (typed, address) => {
    expect(adapterAddress(typed)).toBe(address)
    const adapter = () => readConfig({ OPENGYM_URL: typed, OPENGYM_TOKEN: 'a', HAELAN_URL: 'https://h.example.com', HAELAN_TOKEN: 'b' }).opengymUrl
    if (address !== null) expect(adapter()).toBe(address)
  })
})
