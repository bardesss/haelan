# @haelan/web

The dashboard the browser loads, and the setup wizard that configures an instance. Both talk to
`@haelan/server`; the pages read a person's real derived data through the versioned API.

    pnpm install
    pnpm dev

`pnpm dev` proxies `/api` and `/oauth` to Fastify on 4235, so run `pnpm dev:server` from the
repository root in another terminal. `changeOrigin` is deliberately off in that proxy: the
server compares `Origin` against `Host`, and rewriting the host would make every mutating
request from the dev server look cross origin.

`predev` and `prebuild` regenerate `@haelan/tokens/theme.css` first, so a fresh clone builds
without a manual step. To regenerate it on its own:

    pnpm --filter @haelan/tokens build:css

Colours come from that stylesheet. Never write a literal colour in this package:
`apps/web/test/no-raw-color.test.ts` fails the build if you do, and it knows about hex,
`rgb()`, `hsl()`, `lab()`, `oklch()`, `color()` and the CSS named colours. To change a colour,
edit `packages/tokens` and regenerate.

Charts read token *names* from `@haelan/tokens` and resolve their *values* from
`getComputedStyle` at render time, so a rename in the tokens package is a compile error here and
a theme switch needs no reload.

The theme follows the browser's light or dark setting; the app has no switch of its own. To see the
other one, run `document.documentElement.dataset.theme = 'light'` (or `'dark'`) in the console: every
surface, text colour and chart should change without a reload.

## The setup wizard

`src/setup/` renders at any `/setup/*` path. When the server says setup is unfinished, `Shell.tsx`
sends the browser there from any other address, except an invite link. The server owns which step
is due, derived from what is actually in the database, so the browser asks rather than remembers
and a reload mid wizard resumes correctly.

`SetupApp.tsx` picks the screen from the address and the step, and holds the one `EntryPage` they all
sit in, so the focus moves to the title of each next screen. What somebody can open for themselves
once the server is set up is in `PERSON_PATHS`.

Its one rule, and the reason `CopyField` exists as its own component: **nothing copyable ever
contains a placeholder.** The redirect address is the one haelan is open at, complete. Whether Google
accepts it is asked of the server (`GET /api/setup/address`), which holds the only copy of that
rule. Where it does not, the wizard says which address would work instead of going on.

Forms use the shared vocabulary in `app.css` (`.field`, `.input`, `.form-actions`). Add to that layer
rather than defining inputs a second time beside a screen.

## Pages

`src/routes.tsx` lists every page and its address, and the component for each is in `src/pages/`:

- the ten in the menu, in three groups: Dashboard, Sleep, Recovery and Activity; Health, Body age, Weight
  and Nutrition; Logbook and Records. The menu leaves out Nutrition for somebody who has never logged food
  or drink, or who switched both off. On a phone the first four are a bar along the bottom, and the rest is
  behind More.
- one night (`/sleep/night/:localDate`) and one workout (`/activity/:sessionId`)
- Settings, at the foot of the menu, with pages of its own for sync, sources, corrections and AI access

[`docs/pages.md`](../../docs/pages.md) says what each one shows. The signed-in pages sit in
`src/Shell.tsx`, which also decides between them, the sign-in screen, an invite and the wizard.

[`src/pages/detail/PATTERNS.md`](src/pages/detail/PATTERNS.md) describes the parts the pages are built
from. Use the component it names rather than a copy of it.
