// Writes apps/web/public/app-qr.svg, the code in the phone steps (PhoneSteps.tsx). The file is
// committed; run this again only when the address below changes, and scan the result.
//
// Usage: node scripts/render-app-qr.mjs [folder of qrcode-terminal]
//
// The code comes from qrcode-terminal, which npm brings along, so this repository needs no package
// for one picture. Give its folder when npm is somewhere else or no longer has it.

import { existsSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ADDRESS = 'https://github.com/bardesss/haelan#the-android-companion-app'
// The white edge a scanner needs around the code, in modules.
const QUIET = 4

const IN_NPM = 'node_modules/npm/node_modules/qrcode-terminal'
const folder = [process.argv[2], join(dirname(process.execPath), IN_NPM), join(dirname(process.execPath), '../lib', IN_NPM)]
  .find((one) => one !== undefined && existsSync(one))
if (folder === undefined) throw new Error('qrcode-terminal was not found in npm. Give its folder as the first argument.')

const require = createRequire(import.meta.url)
const QRCode = require(resolve(folder, 'vendor/QRCode'))
const level = require(resolve(folder, 'vendor/QRCode/QRErrorCorrectLevel'))

const code = new QRCode(-1, level.M)
code.addData(ADDRESS)
code.make()

const count = code.getModuleCount()
let dark = ''
for (let row = 0; row < count; row += 1) {
  for (let from = 0; from < count; from += 1) {
    if (!code.isDark(row, from)) continue
    let to = from
    while (to < count && code.isDark(row, to)) to += 1
    dark += `M${from + QUIET} ${row + QUIET}h${to - from}v1h${from - to}z`
    from = to
  }
}
const size = count + 2 * QUIET
// Its own white field, so that it also scans on a dark page.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">`
  + `<path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="#000" d="${dark}"/></svg>\n`
writeFileSync(fileURLToPath(new URL('../apps/web/public/app-qr.svg', import.meta.url)), svg)
console.log(`app-qr.svg: ${size} by ${size} modules, ${svg.length} bytes, ${ADDRESS}`)
