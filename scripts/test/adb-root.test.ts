import { describe, expect, it, vi } from 'vitest'
import { becomeRoot } from '../adb-root.mjs'

vi.spyOn(console, 'log').mockImplementation(() => {})

/** An adb whose `root` fails so many times, as it does just after the emulator has started. */
function fakeAdb(failures: number, user = '0') {
  const calls: string[] = []
  const adb = (...args: string[]) => {
    calls.push(args.join(' '))
    if (args[0] === 'root' && failures-- > 0) throw new Error('Command failed: adb root\nadb: unable to connect for root: closed\n')
    return args[0] === 'shell' ? `${user}\n` : ''
  }
  return { adb, roots: () => calls.filter((call) => call === 'root').length, calls }
}

describe('becomeRoot', () => {
  it('asks once when that works, with the device there before and after', async () => {
    const fake = fakeAdb(0)
    await becomeRoot(fake.adb, { pause: 0 })
    expect(fake.calls).toEqual(['wait-for-device', 'root', 'wait-for-device', 'shell id -u'])
  })

  it('asks again when the connection is closed', async () => {
    const fake = fakeAdb(4)
    await becomeRoot(fake.adb, { pause: 0 })
    expect(fake.roots()).toBe(5)
  })

  it('stops after five attempts, with what adb said', async () => {
    const fake = fakeAdb(Infinity)
    await expect(becomeRoot(fake.adb, { pause: 0 })).rejects.toThrow('unable to connect for root: closed')
    expect(fake.roots()).toBe(5)
  })

  it('does not wait again for a device that never came', async () => {
    const adb = vi.fn(() => { throw Object.assign(new Error('spawnSync adb ETIMEDOUT'), { code: 'ETIMEDOUT' }) })
    await expect(becomeRoot(adb, { pause: 0 })).rejects.toThrow('ETIMEDOUT')
    expect(adb).toHaveBeenCalledTimes(1)
  })

  it('does not take a shell without root for one', async () => {
    const fake = fakeAdb(0, '2000')
    await expect(becomeRoot(fake.adb, { pause: 0 })).rejects.toThrow('still runs as user 2000')
  })
})
