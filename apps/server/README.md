# @haelan/server

The Fastify app. It holds the routes, cookies, redirects, the scheduler and the event stream. The
queries and everything that talks to Google live in `@haelan/core`; the one place here that runs SQL
of its own is the sandbox behind the agent's `sql_query` tool. One port and one SQLite file. A
rebuild of derived data runs in a process of its own, so the server keeps answering.

Default port 4235. Override with `HAELAN_PORT`, the data directory with `HAELAN_DATA_DIR`
(default `/data`), the bind address with `HAELAN_HOST` (default `0.0.0.0`). An install needs none of
them.

## Reading data

Everything about a person's data is versioned at `/api/v1/p/:personId/...`: daily series, baselines,
insights and trends, the read behind each page, nights, workouts, annotations and the logbook,
sources, data types, change tracking, export, and what the phone app sends. The routes live in
`src/routes/v1/`.

One hook guards all of them. A request needs a session, as an `Authorization: Bearer` token or as the
session cookie, and the header wins when both arrive. A `personId` that is not the caller's own is
refused with a 403.

`/trend` smooths in two ways. `weight` and `body_fat` answer the Weight page's line: smoothed by the
days between readings, over every earlier reading, so a day has one figure whichever range is asked
for, and starting again after more than 30 days without a reading. Weight is rounded to 100 g there,
as on the page. Every other metric is smoothed per reading from the start of the asked range, and
answers no points for fewer than three readings.

An agent reads the same data through the MCP tools in [`TOOLS.md`](../../TOOLS.md), over stdio
(`node --experimental-strip-types apps/server/src/mcp.ts --person <name>`) or over `POST /mcp` with a
token made under Settings, AI access. Both go through the same query layer, bound to one person.

## Routes

The routes for setup, signing in, sync and the instance's settings. "Admin" is a session of an admin.

| Route | Auth | What it does |
|---|---|---|
| `GET /api/health` | none | Liveness. Open during setup, because a container probe has no cookie. |
| `GET /api/setup/state` | none | The step that is due, the companion flag, whether a readable Google client is on file, and whether a new one would be taken. Open in both directions; the SPA asks on every load. |
| `POST /api/setup/account` | none | Creates the first person and account together, and logs the owner in. |
| `POST /api/setup/sources` | admin | Stores the choice of Google, the phone or both, and the address. Without Google it finishes setup, and any http(s) address will do. |
| `POST /api/setup/finish` | admin | Finishes setup before anybody signed in to Google. The client and the phone choice stay. |
| `GET /api/setup/address?origin=` | session | The stored address, and whether Google accepts the given one, with its redirect URI. |
| `POST /api/setup/address` | admin | Moves the address during setup, to one Google accepts. |
| `POST /api/setup/instance-url` | admin | Stores the base URL and returns the exact redirect URI to register. |
| `GET /api/setup/redirect-uris` | session | Concrete, complete candidates. Never a placeholder. |
| `GET /api/setup/scopes` | session | The scopes the consent screen declares (`SCOPES` in `packages/core/src/api/oauth.ts`), for the wizard to list. |
| `POST /api/setup/google-client` | admin | Stores the pasted OAuth client, encrypted, and with `baseUrl` the address it was made for. |
| `POST /api/setup/companion` | admin | Finishes setup without a Google client, for the companion app. |
| `GET /api/setup/last-error` | session | The message from the caller's own last failed callback. |
| `GET /oauth/start` | session | Redirects to Google with a signed state. `?from=setup` brings the person back to the wizard. |
| `GET /oauth/callback` | the person's own session | Exchanges the code, probes access, stores the token, marks setup complete and starts a sync. Anyone else is sent back with an error code. |
| `POST /api/auth/login` | none | Session cookie, or 401, or 423 once locked. |
| `POST /api/auth/logout` | none | Destroys the session server side. Immediate, not eventual. |
| `GET /api/auth/me` | session | The person this session belongs to. |
| `GET /api/sync/status` | session | Run state, and the caller's own backfill progress per data type. |
| `POST /api/sync/run` | session | 202 and the run continues, 409 if one is already going, or 429 within a minute of the last one. |
| `GET /api/sync/events` | session | Server sent events: the caller's own progress, plus a keepalive. |
| `GET /api/settings/backfill-horizon` | session | The current horizon and the three choices. |
| `PUT /api/settings/backfill-horizon` | admin | Sets it. A longer one reopens daily types that already finished. |
| `GET /api/settings/instance-url` | session | The base URL and the redirect URI that belongs to it. |
| `PUT /api/settings/instance-url` | admin | Changes the base URL after setup. Google's rule on addresses counts only once there is a client or a connection. |
| `GET /api/settings/update` | session | Whether the update check is on, and the newest release when it is. |
| `PUT /api/settings/update` | admin | Turns the update check on or off. |
| `GET /api/settings/route-basemap` | session | Whether a route may be drawn on a map from a third party. |
| `PUT /api/settings/route-basemap` | admin | Turns that on or off. |

Backups, disk space and the last rebuild are under `/api/settings/maintenance` and
`/api/settings/rebuild`, for admins (`routes/maintenance.ts`). Members and invites, a person's own
profile, MCP tokens and the status panel each have a file of their own in `src/routes/`.

## The setup gate points both ways

While setup is unfinished, every API route that is not a setup route answers `409
setup_incomplete` and names the step that is due. Signing in stays open, because a reload or a
restored database can land on an unfinished wizard without a session. Once setup is finished, the setup routes
themselves answer `409 setup_complete`: after the wizard there is nothing left to paste and no
client left to configure. The client writer and its two read-only helpers are the exception: they
stay open while nobody has a Google connection this server can read, or while there is no client
it can read, so that Google can be added later (`takesGoogleClient` in `setupGate.ts`). Reading the last error and
the address stays open on every instance, for a member who signs in to Google themselves.

Every route after the account step takes a session. The account step cannot, because it is what
mints the one the others present.

The gate governs `/api/` and `/oauth/` only. A document request for `/setup/google` falls
through to the static handler and gets the SPA shell, because that is how the wizard is reached
in the first place and answering it with a JSON 409 would make an unconfigured instance
impossible to configure.

`/oauth/*` stays open after setup, because consent is what brings a revoked connection back and what
connects an invited member. It does not lean on the gate: `/oauth/start` takes a session, and the
callback accepts only a state this instance signed, once, from the browser of the person named in it.

## The session cookie sets Secure only over https

`httpOnly`, `SameSite=Lax`, `Path=/`, 30 days, and `Secure` only when the request arrived over
https, which behind a reverse proxy means `X-Forwarded-Proto`. A LAN instance on plain http
cannot set `Secure`: a browser would drop the cookie and nobody could log in. So on plain http
the cookie is readable by anyone who can sniff that LAN. haelan takes the LAN as its trust boundary.

Mutating requests also carry an Origin check against Host. `SameSite=Lax` already blocks a cross
site form POST; the check closes the gap for clients that send Origin without the cookie policy
being what we assumed.

## One process, one mutex

`SyncRunner` refuses to start a second run while one is in flight, rather than queueing: a
queued run would still be going when the next scheduled tick arrived, and the useful answer to
"sync now" during a sync is that one is already going.

`trigger` awaits the run. `tryStart` takes the mutex synchronously and leaves the run going,
which is what `POST /api/sync/run` calls so the browser gets its 202 before a backfill batch
finishes. Both take the same mutex, so the refusal is a real answer rather than a race. A run
started by hand is also refused for a minute after the last one finished.

A run first fetches the last seven days of every type for everyone connected, or further back when
sync has been away longer. Only then does it backfill. All of it goes through one token bucket.
`probe/findings/scopes.md` measured a ceiling of 300 requests per minute per user; the bucket refills
at 180 with a burst of 10. When Google still refuses somebody, the rest of that run skips them.

The scheduler runs once at boot and then every `instance_settings.sync_interval_minutes`, default 60.
The timer is `unref`ed so an idle tick cannot keep the process alive through a shutdown.

## How far back the backfill goes

The walk goes backwards from today, a day at a time, writing its cursor after every window, so
an instance killed mid-backfill resumes at the day it was on rather than at today. It stops at
the type's horizon or after `batchDays` windows, whichever comes first.

A new connection first gets its last 90 days in one run, batch after batch. After that every run
adds one batch of 14 days per type.

`horizonDaysFor` in `packages/core/src/api/catalogue.ts` decides how far a type goes:

| Types | Horizon |
|---|---|
| Reporting many times a day: steps, distance, active minutes, active zone minutes, active energy, heart rate, heart rate variability, oxygen saturation | 365 days |
| Everything else | The choice made in setup or in Settings: 1, 2 or 5 years. 2 by default. |

The types in the first row are capped because they are most of the size. The cap is a choice about
disk space, not a limit of Google's. Floors and total calories have no backfill: Google only answers
them as totals, and their first sync asks for the whole chosen period at once.

Each person picks which data types to fetch, in the wizard and under Settings, What to sync. All of
them are on until somebody turns one off.

## Testing

`test/harness.ts` builds a server on a temporary SQLite database with a stubbed Google. It
injects seams that production leaves alone, among them a `limiter` (a pass through, so a suite is not
gated on wall clock refill), `backfillBatchDays` (one window per type rather than fourteen),
`sprintDays` (two days rather than ninety), and the endpoint overrides that point the client and the
token provider at the stub.

`test/e2e-setup.test.ts` runs the whole route over a real socket against a real `node:http` stub,
from an empty volume to rows in tier 2, and asserts the second run writes no new ones.

Every payload the stub serves is built by `packages/core/src/testing/payloads.ts`, which invents
every value it emits. Nothing under `probe/samples/` is ever read by a test.
