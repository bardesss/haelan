# Contributing

## The bar, written down in advance

This is one household's instance, not a platform, so what would be accepted is decided here rather
than per pull request.

**Accepted:** a fix. A feature that makes sense for one household running its own copy. A new
translation. Documentation that corrects itself against the code.

**Not accepted:** anything serving a different shape of deployment. Hosting for others, public
internet exposure, writing data back to Google. The [Non-goals](README.md#non-goals) section says
why, and it is linked rather than restated.

If you are unsure which side of that line something falls on, open an issue before building it.
A rejected pull request costs you more than a rejected idea does.

## Before you open a pull request

```
pnpm typecheck
pnpm test
```

CI runs both again, plus `pnpm build`, a check that the generated stylesheet is not tracked, and
the commit message rule below. Nothing in CI is unavailable to you locally.

**A change touching derivation or mapping needs a version bump.** Rows built under the old rules
sitting beside rows built under the new ones is exactly what `DERIVATION_VERSION` and
`MAPPING_VERSION` exist to prevent. Moving either one rebuilds every derived row from the archive
on the next boot, which is not free: see [Upgrading](docs/upgrading.md) for what one actually cost,
and add the release to its table. Bumping when you did not need to wastes a user's eleven minutes. Not bumping
when you should have leaves them with two generations of rows in one table and no error to tell
them.

## Development

```
pnpm install
pnpm test
pnpm typecheck
git config core.hooksPath .githooks
```

That last line is once per clone. It enables `.githooks/commit-msg`, which refuses a commit message
carrying a Claude Code session link. CI checks the same rule on every push and pull request.

Node 22.14 or later. The suite runs against temporary SQLite databases and needs no credentials: every
payload it reads is synthetic, and the one test that speaks HTTP speaks it to a stub on localhost.

Two processes in development, in separate terminals. Vite serves the app and proxies `/api` and
`/oauth` to Fastify, so the browser sees one origin and the session cookie behaves as it does in
production behind one port.

```
pnpm dev:server      Fastify on 4235
pnpm dev             Vite, proxying to it
```

For the single port arrangement production uses, build the bundle first and run the server alone: it
serves `apps/web/dist` when that directory exists.

```
pnpm build
HAELAN_DATA_DIR=./.local-data pnpm start
```

`pnpm start` runs from the repository root, so a relative `HAELAN_DATA_DIR` is relative to the root
too. The server prints the resolved absolute path at boot.

## Where things are

```
packages/core     the only package that issues SQL or talks to Google
packages/tokens   design tokens, emitted to CSS custom properties
apps/server       Fastify: routes, cookies, the scheduler, the setup wizard's API, the MCP server
apps/web          React and Vite: the dashboard and the setup wizard
apps/android      the Android app
demo              what records the public demo's answers
docs              documentation for people who run haelan
proxmox           the Proxmox installer
scripts           the demo seed, the enum drift check, the image boot check and the site build
site              the landing page
assets            the brand and the screenshots, listed once in scripts/screenshots.mjs
probe             the scripts that measured Google's API first, and what they found
```

`probe/findings/` stays because the wizard's console copy and the redirect URI rules cite it. The
scripts beside it are throwaway and go when something needs the space.

`packages/core/README.md` documents the store and the API client, `apps/server/README.md` the HTTP
surface, `apps/web/README.md` the dashboard and the wizard, `apps/android/README.md` the app, and
[`TOOLS.md`](TOOLS.md) the MCP tools and how to connect over HTTP.

**A file directly in `docs/` is tracked; a folder in it is not.** Specs and plans live in such folders:
they are working documents for whoever is building, not part of what ships.

## Translations

The app ships English and Dutch, both complete at 2563 keys. Locales are plain JSON
(`apps/web/src/i18n/en.json`, `apps/web/src/i18n/nl.json`), imported and registered in a `resources`
map in `apps/web/src/i18n/index.tsx`; `fallbackLng` is `en`. The language comes from the browser's
`navigator.language`; there is no in-app switch.

Adding one is three steps: copy `en.json`, translate its 2563 keys, then import and register it beside
`en` and `nl`. Translate all of them. i18next falls back per key rather than per file, so a half-finished
locale shows one screen carrying two languages at once.

## Screenshots

`scripts/screenshots.mjs` lists every screenshot, for the README and the landing page alike. They show the
data `scripts/seed-demo.mjs` generates from a fixed seed, so the same day draws the same picture. The
current ones were taken from the built demo (`pnpm demo:all`), in English at 1440x900, with its notice
closed. Activity is in the light theme, the rest in the dark one. Its clock stands at midday on 2026-09-06.
The dashboard shows `/?day=2026-09-02`, the newest day with something worth noting, Activity and Health show
August (`?range=month&on=2026-08-06`), and Recovery its three months (`?range=3months`). The demo holds a
past period only under the 6th. The four phone pictures, `android-*.png`, stand in
a row in the README and on the site, in a section on the app. Each is a picture the Android app's emulator tests
make in CI (artifacts `haelan-android-pictures-1` to `-3` of an Android run on master, kept for 14 days), in English, in the dark
theme and with normal letters: `dashboard-full-dark-1.0-en-1`, `sleep-night-dark-1.0-en-1`,
`streets-block-dark-en-1` and `logbook-dark-1.0-en-1`. The phone's own bars are cut off, which leaves rows 66 to
1793 of 1920, and the rest is scaled from 1080x1728 to 720x1152. They show the made-up figures of the tests.

After a change to the list, `pnpm readme:screenshots` writes the README's two blocks again.

## Conventions

- **No em dashes anywhere:** prose, documentation, UI copy, code comments, commit messages.
- **No agent session links in commit messages or pull request bodies.** `Co-Authored-By` trailers
  are attribution and are welcome; a session URL is meaningless to everyone but the account that
  created it. Enforced by `.githooks/commit-msg` and by CI.
- **Comments are sparse and record why, not what.**
- **Real health data never gets committed.** Archived payloads stay gitignored and every test
  fixture is synthetic. `packages/core/src/testing/seed.ts` generates realistic data
  deterministically, and it exists so that nobody is ever tempted to paste in a real day.
- **No parameter properties, enums or decorators.** The server runs under Node's type stripping,
  which does not implement them. `pnpm typecheck` catches it.
- **Every change reaches `master` through a pull request, and nothing is ever force pushed.**

That last rule has exactly one exception, recorded here rather than quietly. On 2026-08-22,
`master` was rewritten once to strip agent session links from 22 commit messages, before the
repository was public and while nothing else had cloned it. Content was untouched, verified by the
rewritten tree being byte-identical to the original and by the commit count and every
`Co-Authored-By` line surviving. The merge references on pull requests #30 through #38 point at
commits that rewrite left unreachable. There is no second exception.

## A reader that feeds a number says what it honours

A reader written to draw a chart and later reused to produce a number silently inherits decisions
that were only ever right for drawing. That happened twice in one branch (#191), and both times it
was the same defect. `readSession` served sleep as well as exercise, so a cardio load summed a
Banister exponential over a sleeping person's span and answered 65.10 TRIMP for a 480 minute night,
with a basis that made the figure look fully accounted for. `readWindow` flags sample scope
exclusions rather than dropping them, deliberately, because a chart needs the point in order to
anchor an exclusion marker on it; a derived number that keeps them counts readings their owner
disowned, and one page ended up showing three answers to a single question.

So a reader whose output is stored or printed as a number states three things in its own header:

- **Which session kinds it honours**, and what it does with the others. A detail page knows what it
  asked for. A derived number has no such context and will sum whatever it is handed.
- **Which override actions it honours.** `exclude` and `correct` are separate decisions, and a
  reader may legitimately want one and not the other. Naming both is what makes it a choice rather
  than an accident.
- **Whether it is thinned**, and if so, that no derived number may be computed from it. A point
  budget is an argument about display, and a number that moves when a chart's budget moves is not
  measuring anything.

`query/sessionHeartRate.ts` states all three and is the worked example. The two display oriented
decisions it guards against both live in `query/intraday.ts`, which carries a note pointing back
here, because that is where someone reaching for them will be standing.

Neither defect was caught by a task level review. Both took a whole branch reviewer reading the
spec's own argument back against the code, which is a gate too late, and too expensive to run, to
be the one that catches this class.

## The name, the mark and the tokens

**The display name is Hælan. Everything anybody types is `haelan`.** The æ is the display spelling
and nothing else: the package, the container image, the command, the repository and every
instruction in the tool catalogue stay `haelan`, because those are the strings a reader has to
reproduce. The name is not translated copy either, so it stays Hælan in every language rather than
going through i18n. It is Old English **hǣlan**, "to heal, to make whole", from **hāl**, "whole", which
also gave English *health*: a complete history shows more than one reading does. It stays clear of the
API it reads on purpose, since calling this "Google Health something" would borrow a trademark.

**Colour, spacing and type have one definition, in `packages/tokens`.** They live there as
TypeScript and are emitted, as CSS through `scripts/build-css.ts` and as Android resources through
`scripts/build-android.ts`, with light and dark resolved from the same values. Nothing
downstream hard codes a colour: `apps/web/test/no-raw-color.test.ts`
is what enforces that, and CI separately checks the generated stylesheet is not tracked. A surface written in another language gets its own emitted target
from that package rather than a copied palette.

**The mark is `assets/brand/mark.svg`, drawn once and painted by whatever holds it.** It takes
`currentColor` and carries no fill or stroke of its own, which is why a single definition serves the
rail, the sign in page and the setup card in both themes. `apps/web/test/brand-mark.test.tsx` pins
that. A hard coded colour there is the regression that would quietly need a second asset back.

**Voice: only what is shipped, and polished rather than salesy.** Documentation describes what works
today, and anything unbuilt stays in the roadmap, labelled as such. A public repository listing
unbuilt features as features spends trust it cannot get back. Where a smooth sentence and an
unflattering accurate one disagree, the accurate one ships: the README names a realistic 2 GB,
and says that somebody has to do the Google Cloud step by hand. If a draft needs a
disclaimer to be true, rewrite the claim rather than adding the disclaimer.

## Pull request titles, and the release they cut

**A pull request title is a conventional commit**, because merging squashes it onto master and
Release Please reads it there to decide whether a release exists and how big it is. A prose title
is not a style disagreement, it is a release that silently never happens. CI checks the title on
every push to a pull request.

```
feat: an instance's address can be changed after setup
fix(web): stack the log table into cards on a phone
docs: the contributor rules move to their own file
```

`feat` and `fix` cut a release, minor and patch. `docs`, `test`, `ci`, `build`, `chore`, `perf`,
`refactor` and `revert` land on master and cut nothing, which is right for a change nobody running
the dashboard would notice. A breaking change takes a `!` before the colon and cuts a major.

Write the title for somebody reading the changelog later, not for the reviewer reading the diff
now. It is the sentence that outlives the pull request.

## The changelog

**CHANGELOG.md is generated. Do not edit it.** Release Please rewrites it from the titles above
when it opens its release pull request, and a hand-written entry there is overwritten without
warning. This is the opposite of the rule that stood until 1.1.0, where entries were written by
hand in the same pull request as the change.

The reasoning behind the swap: releases were being forgotten. Merging does not release, and the
tag was missed twice on the first day this repository was public, so work sat finished and
unreleased. Automation that cuts the release from what already merged removes the step that was
being skipped.

What moved rather than disappeared is the prose. A changelog entry is now one line, and the
reasoning belongs in the pull request body it links to, which is where this project already
writes at length.

Releasing is therefore: merge your change, and Release Please opens or updates a release pull
request. Merging **that** is what publishes. The image is built, both architectures are booted,
and only then does the release stop being a draft, so a release page never points at an image
that failed to reach the registry.

If that job goes red the release stays a draft, which is the intended outcome rather than a
half-finished one: nobody browsing sees a version whose image is missing. Fix the cause and re-run
the job, because publishing the draft by hand from the Releases page produces exactly the release
pointing at nothing that the ordering is there to prevent. The git tag exists either way, and is
meant to -- Release Please cannot find its own previous release without it.

## If you are working with a coding agent

Welcome, and held to the same bar. Not a lower one, and not a separate one. haelan is itself built
with one. A change is judged by whether it holds up, so there is no separate review track and
nothing to disclose beyond being straight about what was actually verified.

This section is written to be read by an agent, and all of it applies.

**The bar here is measurement rather than assertion.** That is a higher bar than the tests passing,
and it is the one thing most likely to be missed, because a change can satisfy every instruction it
was given and still be wrong. Five failure modes have actually produced work in this repository
that *looked* finished:

- **A green test proves nothing until you have seen it fail for the right reason.** Break the code
  the test names, watch it go red, restore it, and say in the pull request what it printed. A pin
  written here once asserted step coverage only, and ratified the exact regression it had been
  written to prevent. Tests that have never been red are decoration.

- **Assert the value, not a substring of it.** `toContain('412')` stays green when the precision
  breaks and the cell reads `412.0`. Assert the cell.

- **A number in a commit message or a pull request came from running something.** Not from what
  running it was expected to produce. A timing claim in the README was once fourteen times out
  because it was reasoned about instead of measured.

- **Read the whole diff, not each change in isolation.** Reviewing a change against the
  instructions it was given confirms it matched them. It cannot tell you the instructions were
  wrong, and repeatedly here they were. Whole-branch review caught what per-change review could
  not, every time.

- **Open the artefact, not the page.** A screenshot captured mid-animation, a chart with a broken
  axis, a navigation rail with its last item cut off: each of those passed every check that looked
  at the running app, and was obvious the moment somebody opened the file that shipped.

And one hard rule, because breaking it is worse than any broken feature: **never hand-write a test
fixture that looks like real health data, and never paste in a real one.** Use the seed generator.
A plausible fabricated day is worse than no fixture, because the test passes and the shape was
never the API's; a real one is somebody's medical history in a public git history, permanently.
