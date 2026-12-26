import { readFileSync, readdirSync } from 'node:fs'
import { expect, it } from 'vitest'

// in-browser-steps.test.tsx asserts what these six show; this one notices a seventh.
it('leaves no such link in the source without asking whether this is the app', () => {
  const src = new URL('../src/', import.meta.url)
  const linking = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.tsx') && !name.startsWith('demo/'))
    .map((name) => [name, readFileSync(new URL(name, src), 'utf8')] as const)
    .filter(([, text]) => /<a\b[^>]*?(\bdownload\b|\/oauth\/start|\/api\/|href=\{exportPath\})/.test(text))
  expect(linking.map(([name]) => name).sort()).toEqual([
    'auth/ConnectGoogle.tsx', 'auth/GooglePermissions.tsx', 'components/ControlRow.tsx',
    'components/PeriodSheet.tsx', 'pages/settings/ThisServer.tsx', 'setup/GoogleSignIn.tsx',
  ])
  expect(linking.filter(([, text]) => !text.includes('isInAndroidApp()')).map(([name]) => name)).toEqual([])
})
