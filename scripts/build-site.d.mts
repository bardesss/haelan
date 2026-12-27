// A declaration shim for build-site.mjs, read only by scripts/test/build-site.test.ts and
// scripts/test/site-assets.test.ts. TypeScript resolves a `.mjs` import against a same-named
// `.d.mts` beside it without needing `allowJs` anywhere in the program. Keep it in sync with
// what build-site.mjs exports.
export function attr(value: string): string
export function renderPage(template: string, values: Record<string, string>): string
export function releaseStamp(rootDir: string): { version: string, releaseDate: string }
export function androidVersion(rootDir: string): string
export function copyDemo(fromDir: string, outDir: string): string[]
export function buildSite(rootDir: string, outDir: string): string[]
export function ribbonHtml(): string
export function shotId(shot: { file: string }): string
export function pngSize(path: string): { width: number, height: number }
export function galleryHtml(dir?: string): string
export function appHtml(dir?: string): string
export function lightboxHtml(dir?: string): string
