import { setTimeout as sleep } from 'node:timers/promises'

/**
 * Restarts adb on the emulator as root. Just after the start of Android it can drop the connection
 * ("unable to connect for root: closed"), so this waits for the device and tries again, five times.
 * Then it throws what the last attempt said. A device that never comes is not waited for again.
 *
 * @param {(...args: string[]) => string} adb runs adb and throws when it fails
 */
export async function becomeRoot(adb, { attempts = 5, pause = 3000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      adb('wait-for-device')
      adb('root')
      adb('wait-for-device')
      const user = adb('shell', 'id -u').trim()
      if (user === '0') return
      throw new Error(`adb root: the shell still runs as user ${user}`)
    } catch (error) {
      if (attempt === attempts || error?.code === 'ETIMEDOUT') throw error
      console.log(`adb root, attempt ${attempt} of ${attempts}: ${error instanceof Error ? error.message.trim() : error}`)
      await sleep(pause)
    }
  }
}
