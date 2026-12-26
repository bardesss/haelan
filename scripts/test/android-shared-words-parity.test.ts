import { readdirSync, readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import en from '../../apps/web/src/i18n/en.json' with { type: 'json' }
import nl from '../../apps/web/src/i18n/nl.json' with { type: 'json' }

// A page of the app says what the website says in the same words. Each page lists the texts it shares
// in shared-words/<page>.json, as resource name to key in the web's catalogue, and this holds both
// languages to it, placeholders included.
const APP = new URL('../../apps/android/app/', import.meta.url)
const WORDS = new URL('shared-words/', APP)

const at = (catalogue: object, key: string): unknown =>
  key.split('.').reduce<unknown>((part, step) => (part as Record<string, unknown> | undefined)?.[step], catalogue)

/** Every string in `dir`, whichever file it is in, as the app prints it. */
function resources(dir: string): Map<string, string> {
  const folder = new URL(`src/main/res/${dir}/`, APP)
  const texts = new Map<string, string>()
  for (const file of readdirSync(folder).filter((name) => name.startsWith('strings'))) {
    const xml = readFileSync(new URL(file, folder), 'utf8')
    for (const [, name, text] of xml.matchAll(/<string name="([a-z0-9_]+)"[^>]*>([^<]*)<\/string>/g)) {
      texts.set(name!, text!.replaceAll("\\'", "'").replaceAll('&amp;', '&'))
    }
  }
  return texts
}

const pages = readdirSync(WORDS)

describe('the words the app shares with the website', () => {
  it('are listed for the frame and for More', () => {
    expect(pages).toEqual(expect.arrayContaining(['frame.json', 'more.json']))
  })

  describe.each([['values', en], ['values-nl', nl]] as const)('in %s', (dir, catalogue) => {
    const texts = resources(dir)

    it.each(pages)('are the website\'s: %s', (page) => {
      const keys = JSON.parse(readFileSync(new URL(page, WORDS), 'utf8')) as Record<string, string>
      const names = Object.keys(keys)
      expect(names.filter((name) => typeof at(catalogue, keys[name]!) !== 'string'), 'no such key on the website').toEqual([])
      expect(Object.fromEntries(names.map((name) => [name, texts.get(name)])))
        .toEqual(Object.fromEntries(names.map((name) => [name, at(catalogue, keys[name]!)])))
    })
  })
})
