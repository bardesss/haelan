import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'

// The encrypted prefs are sealed with a Keystore key that never travels with a backup. A restored
// prefs file therefore cannot be opened on the new device. Excluding every prefs file from every
// backup path keeps that from happening, the plaintext fallback and the file of earlier app versions
// included; this guard reads the real files so the rules cannot drift from the names in the code.
const root = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')

const manifest = read('apps/android/app/src/main/AndroidManifest.xml')
const store = read('apps/android/app/src/main/java/com/haelan/android/SessionStore.kt')
const legacy = read('apps/android/app/src/main/java/com/haelan/android/LegacyStore.kt')
const extraction = read('apps/android/app/src/main/res/xml/data_extraction_rules.xml')
const fullBackup = read('apps/android/app/src/main/res/xml/backup_rules.xml')

function constant(source: string, name: string): string {
  const match = source.match(new RegExp(String.raw`const val ${name} = "([^"]+)"`))
  if (!match) throw new Error(`${name} not found`)
  return match[1]
}

const files = [constant(store, 'FILE_SEALED'), constant(store, 'FILE_PLAIN'), constant(legacy, 'FILE')]
const excludes = files.map((f) => `<exclude domain="sharedpref" path="${f}.xml"/>`)

function block(xml: string, tag: string): string {
  const match = xml.match(new RegExp(String.raw`<${tag}[\s>][\s\S]*?</${tag}>`))
  if (!match) throw new Error(`<${tag}> not found`)
  return match[0]
}

describe('android backup rules', () => {
  it('reads the three prefs file names', () => {
    expect(files).toEqual(['haelan_sealed', 'haelan', 'haelan_secure'])
  })

  it('the manifest points at both backup rule files', () => {
    expect(manifest).toContain('android:dataExtractionRules="@xml/data_extraction_rules"')
    expect(manifest).toContain('android:fullBackupContent="@xml/backup_rules"')
  })

  it('every backup section excludes every prefs file', () => {
    for (const section of [
      block(extraction, 'cloud-backup'),
      block(extraction, 'device-transfer'),
      block(fullBackup, 'full-backup-content'),
    ]) {
      for (const line of excludes) expect(section).toContain(line)
    }
  })
})
