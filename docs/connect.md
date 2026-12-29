# Connect your own app

An app can send the workouts it recorded to haelan, with their exercises and sets. haelan puts them
together with what the watch recorded of the same session, and an AI agent reads the result over
[MCP](../TOOLS.md). Your app does the logging. haelan does the combining.

You can build this into your own app, or write a small program between an existing app and haelan: an
adapter. The [openGym adapter](../adapters/opengym/README.md) is one, and it uses nothing that is not
on this page.

**This API is experimental.** It needs haelan 2.36.0 or later, and one source uses it so far. Until a
second, different one does, the format can still change. Changes will be in the
[changelog](../CHANGELOG.md).

It takes workouts, and nothing else yet. There is no way to read health data through it.

- [Send your first workout](#send-your-first-workout)
- [Tokens](#tokens)
- [The workout format](#the-workout-format)
- [Correcting, repeating and deleting](#correcting-repeating-and-deleting)
- [Errors](#errors)
- [One session, several sources](#one-session-several-sources)
- [What an agent reads](#what-an-agent-reads)
- [Writing an adapter](#writing-an-adapter)

## Send your first workout

You need a running haelan ([install](../README.md#install)) and `curl`. The commands are for a Linux or
macOS shell, or Git Bash on Windows. To try this without touching your own history, use an instance
with [made-up data](../README.md#try-it-without-a-google-account).

1. In haelan, go to **Settings -> Connected apps** and press **Create token**. Fill in the name of the
   app, such as `My gym app`, and what the token is for, such as `laptop`. Copy the token: it is shown
   once.

2. Put the token in your shell, and the address you open haelan at in your browser. If the page you just
   used shows an address with `/api/connect/v1` behind it, leave that part out: the commands below add it.

   ```sh
   export HAELAN_URL=http://localhost:4235
   export HAELAN_TOKEN=hcon_...
   ```

3. Ask haelan what the token is:

   ```sh
   curl "$HAELAN_URL/api/connect/v1/me" -H "Authorization: Bearer $HAELAN_TOKEN"
   ```

   ```json
   {"label":"laptop","sourceName":"My gym app","scopes":["workouts:write"],"expiresAt":"2027-03-29T13:15:18.158Z"}
   ```

4. Save this as `workout.json`:

   ```json
   {
     "workouts": [
       {
         "id": "w_1001",
         "startedAt": "2026-12-28T18:30:00+01:00",
         "endedAt": "2026-12-28T19:15:00+01:00",
         "type": "STRENGTH_TRAINING",
         "title": "Kettlebell",
         "exercises": [
           {
             "name": "Kettlebell swing",
             "externalId": "0549",
             "muscles": ["glutes", "hamstrings"],
             "sets": [
               { "set": 1, "kg": 16, "reps": 10, "kind": "warmup" },
               { "set": 2, "kg": 24, "reps": 15, "rpe": 7 },
               { "set": 3, "kg": 24, "seconds": 40 }
             ]
           },
           {
             "name": "Kettlebell press",
             "externalId": "0531",
             "note": "Slow on the way down",
             "sets": [
               { "set": 1, "kg": 16, "reps": 8, "side": "left" },
               { "set": 1, "kg": 16, "reps": 7, "side": "right" }
             ]
           }
         ]
       }
     ]
   }
   ```

5. Send it:

   ```sh
   curl "$HAELAN_URL/api/connect/v1/workouts" \
     -H "Authorization: Bearer $HAELAN_TOKEN" \
     -H "Content-Type: application/json" \
     --data-binary @workout.json
   ```

   ```json
   {"received":1,"changed":1}
   ```

The workout is now on the Activity page, on 28 December 2026. Send the same file again and the
answer is `{"received":1,"changed":0}`: nothing is stored twice. To remove it, see
[deleting](#deleting).

## Tokens

Every request carries the token in a header: `Authorization: Bearer hcon_...`.

- **A token belongs to one person.** Workouts go to the account that made the token. No request names a
  person, and an admin cannot make a token for somebody else.
- **It can write workouts and nothing else.** It cannot read health data. The tokens under
  **Settings -> AI access**, which start with `hmcp_`, do not work here, and this one does not work there.
- **It ends** after 30, 90 or 365 days, whichever was chosen. It ends earlier when somebody revokes it, or
  when the password of the account is changed or reset. Workouts that were sent stay.
- **The app name is the source.** All workouts sent with the token get that name as their source. When a
  token ends, make the next one with the same name, and the history stays together. Capitals make no
  difference. A name has 1 to 40 letters, digits, spaces, dots, dashes or underscores.

`GET /api/connect/v1/me` answers the label, the source name, the scopes and when the token ends. Use it to
check a token at the start, and to warn the user before it ends.

Use HTTPS whenever the request leaves your own network, since the token travels in the header. The server
sends no CORS headers, so a web page on another address cannot call this API from the browser. Call it
from a server or from the app itself.

## The workout format

`POST /api/connect/v1/workouts` takes a JSON object with one field, `workouts`: a list of at most 200
workouts. The whole request can be 8 MiB.

Rules that hold everywhere:

- **Leave out what you do not know.** An absent field means "not known". `null` is refused, and a zero
  means a real zero.
- **Unknown fields are refused**, so `weight` instead of `kg` is an error and not a lost value.
- **Kg and seconds only.** Convert before you send.
- Numbers are JSON numbers, not text. Spaces around a text are removed, and what is left cannot be empty.

### A workout

| Field | Required | What it holds |
|---|---|---|
| `id` | yes | Your own id for this workout, always the same one. 1 to 100 characters: `A-Z`, `a-z`, `0-9`, `.`, `_`, `:` and `-` |
| `startedAt` | yes | Start, with seconds and an offset: `2026-12-28T18:30:00+01:00` |
| `endedAt` | yes | End, written the same way |
| `type` | no | What kind of workout it was, such as `STRENGTH_TRAINING`. See [types](#types) |
| `title` | no | The name of the workout, up to 200 characters |
| `exercises` | no | At most 100 exercises, in the order they were done |

Only the id and the two times are required, so an app that logs no sets can still send its workouts.

**Times.** Use the offset of the place where the person was, not of your server. `Z` is refused, because
the offset decides which day the workout is on: the local day on which it ended. If the person really was
at UTC, write `+00:00`. The end is after the start and at most 24 hours later. Offsets run from `-12:00`
to `+14:00`. A start before 1980, or more than 24 hours ahead of the server's clock, is refused.

**Two apps can use the same id.** An id only has to be unique within one source of one person.

### An exercise

| Field | Required | What it holds |
|---|---|---|
| `name` | yes | The name the person knows it by, up to 200 characters |
| `externalId` | no | Your own id for this exercise, up to 200 characters |
| `muscles` | no | At most 20 words of up to 50 characters. haelan passes them to the agent and calculates nothing with them |
| `note` | no | What the person wrote about it, up to 2,000 characters |
| `sets` | yes | 1 to 100 sets, in the order they were done |

Send `externalId` when you have one. It is what ties the history of an exercise together, so renaming the
exercise keeps its history. Without it the name does that, and a new name starts a new history. So does
adding an `externalId` later, until you have sent the older workouts again with it.

### A set

| Field | Required | What it holds |
|---|---|---|
| `set` | yes | The number of the set within the exercise, a whole number from 1 to 1000 |
| `reps` | one of these two | Whole number from 0 to 10000 |
| `seconds` | one of these two | How long it took or was held: above 0, up to 86400 |
| `kg` | no | From 0 to 2000 |
| `side` | no | `left` or `right` |
| `kind` | no | `warmup` or `drop`. Leave it out for a normal set |
| `rpe` | no | Rate of perceived exertion, from 0 to 10 |
| `rir` | no | Reps in reserve, from 0 to 20 |

A set needs `reps`, `seconds` or both. `kg`, `seconds`, `rpe` and `rir` can have decimals.

- **Left and right** are two rows with the same `set` number, because their figures can differ. They count
  as one set, and their reps and kg are added up. With two different numbers they count as two sets.
- **Warm-ups** are stored, and shown on the workout's page and to the agent, but stay out of totals and best sets.
- **Drop sets** get a row of kind `drop` for each lower weight, after the set they follow and with the same
  `set` number. Each row counts as a set.
- **`kg` is the weight as the person logged it.** With two dumbbells, some apps log one and some log both.
  haelan does not guess. Do not double or halve it.
- **Body weight** exercises have no `kg`. Send only an added weight.
- **A failed lift** is `reps: 0`. It never becomes the best set.

### Types

`type` is one of the names Google Health uses for a kind of exercise. For strength training these fit:

`STRENGTH_TRAINING`, `WEIGHTLIFTING`, `FUNCTIONAL_STRENGTH_TRAINING`, `POWERLIFTING`,
`OLYMPIC_WEIGHTLIFTING`, `FREE_WEIGHTS`, `WEIGHT_MACHINES`, `BODY_WEIGHT`, `CALISTHENICS`,
`RESISTANCE_BANDS`, `CORE_TRAINING`

Others are `RUNNING`, `BIKING`, `WALKING`, `SWIMMING_POOL`, `ROWING_MACHINE`, `HIIT`, `CROSSFIT`, `YOGA`
and `WORKOUT`, which only says that it was a workout. The full list is in
[`enums.ts`](../packages/core/src/api/enums.ts), and the error for an unknown type repeats it.

Send a type when you know it. Without one, a workout that no other source recorded has no name but its
title. `SAUNA`, `DRIVING` and a few others are not workouts to haelan: they are listed but not counted.

A workout with at least one set that is not a warm-up counts as strength training in the body age, unless
its type is an endurance sport such as `RUNNING`. The person can decide otherwise on its page.

## Correcting, repeating and deleting

### The answer to a request

```json
{"received":2,"changed":1}
```

`received` is how many workouts the request held. `changed` is how many of them were new or different from
what was stored. A request is taken as a whole or refused as a whole: with one wrong workout in it, none is
stored.

### Correcting and repeating

To correct a workout, send it again in full under the same `id`. It replaces the earlier one, with all its
exercises and sets. A set you leave out is gone. You cannot send only the part that changed.

Sending the same workout again changes nothing. So after a timeout or a lost connection, send the request
again: it never makes a double.

### Deleting

```sh
curl -X DELETE "$HAELAN_URL/api/connect/v1/workouts/w_1001" \
  -H "Authorization: Bearer $HAELAN_TOKEN"
```

```json
{"deleted":true}
```

Send no body and no `Content-Type`. An id that is not there answers `{"deleted":false}` with status 200, so
repeating a deletion is not an error. You can only delete what the same source sent. Sending the workout
again brings it back.

## Errors

An error has a status and this body:

```json
{
  "error": {
    "kind": "config",
    "code": "config",
    "message": "workouts[0] (w_1001): exercises[0].sets[1].reps must be a whole number from 0 to 10000"
  }
}
```

The message names the first problem only, and `workouts[0]` counts from zero. The id is there when it is a
valid one. Decide by the status, and show or log the message.

| Status | `code` | What happened | What to do |
|---|---|---|---|
| 400 | `config` | Something in the request is wrong, and the message says what | Correct it. The same request will be refused again |
| 400 | `bad_request` | The body is empty or is not JSON | Send valid JSON. For a `DELETE`, leave out `Content-Type` |
| 401 | `no_connector_token` | The token is missing, wrong, expired or revoked, or the account is suspended. The answer does not say which | Stop, and ask the user for a new token |
| 403 | `missing_scope` | The token may not do this. Every token can write workouts now, so you will not meet it yet | Stop, and ask the user for a new token |
| 404 | `not_found` | No such path or method | Check the address. It ends in `/api/connect/v1/workouts` |
| 413 | `payload_too_large` | The request is over 8 MiB | Send fewer workouts at a time |
| 415 | `unsupported_media_type` | The body was sent as something else, such as a form | Send `Content-Type: application/json` |
| 500 | `internal_error` | A fault in haelan | Try again later. If it stays, [report it](https://github.com/bardesss/haelan/issues) |
| 503 | `transient` | haelan is rebuilding its history, for example after an upgrade | Try again in a few minutes. There is no `Retry-After` header |
| 503 | `database_busy` | Something else is writing | Try again in a minute |

Two mistakes in the path of a `DELETE` are answered before haelan reads them, in another shape: an id over
100 characters gives 414, and a broken `%` escape gives 400. There `error` is a text and not an object:

```json
{"error":"Bad Request","code":"FST_ERR_BAD_URL","message":"'/api/connect/v1/workouts/a%zz' is not a valid url component","statusCode":400}
```

A proxy in front of haelan can also answer by itself, with a page that is not JSON or with a lower size limit.
Do not assume that every error has the body above.

### Messages of a 400

These are the ones you are most likely to meet:

| Message | Cause |
|---|---|
| `workouts[0] (w_1001): startedAt must be a date and time with seconds and an offset, such as 2026-12-28T18:30:00+01:00 (UTC is +00:00, not Z)` | A time that ends in `Z`, or has no offset or seconds |
| `workouts[0] (w_1001): endedAt must be after startedAt` | The times are the same or swapped |
| `workouts[0] (w_1001): endedAt must be at most 24 hours after startedAt` | A session that was left running |
| `workouts[0] (w_1001): startedAt is more than 24 hours ahead of the clock of this server` | A wrong clock on either side |
| `workouts[0] (w_1001): exercises[0].sets[0] needs reps, seconds or both` | A set with only a weight |
| `workouts[0] (w_1001): exercises[0].sets[0].weight is not a known field` | A misspelt or unknown field |
| `workouts[0] (w_1001): exercises[0].sets[0].kg must not be null, leave out a field that is not known` | A `null` |
| `workouts[0] (w_1001): exercises[0].name is missing` | A required field is absent |
| `workouts[0]: id must be 1 to 100 letters, digits, dots, dashes, underscores or colons` | An id with another character in it |
| `workouts[1] (w_1001): id is already used by workouts[0] of this request` | One id twice in one request |
| `workouts must be a list of at most 200 workouts` | Too many at once |
| `the body must be an object` | The body is not a JSON object, or it was sent as `text/plain`, which some HTTP clients do by default. Send `Content-Type: application/json` |

## One session, several sources

A gym session often reaches haelan more than once: from your app, from the watch, and sometimes from Health
Connect as well. haelan stores each copy and shows them as one workout.

**When copies are one workout.** When they overlap for more than half of the shorter one. An app session
from 18:30 to 19:15 and a watch session from 18:33 to 19:20 are one. Names and types are not compared,
except that a workout never joins something that is not one, such as `SAUNA`. So send real times. If you do not know when a workout started or ended, leave it out: a
guess can put the sets on the wrong workout.

**What comes from where.** One copy decides the start, the end and the minutes. The other copies fill in
what it does not have, such as heart rate, calories or a title. When the deciding copy says only
`WORKOUT`, the type comes from a copy that names one. The sets always come whole from one copy, so two apps
that logged the same session never double them.

**Which copy decides.** The person puts their sources in order under **Settings -> Sources**, and the
highest one decides. Until the person saves an order that includes your app, it ranks below every other
source. So the watch normally keeps its start and end, and your app adds the sets. An app cannot change
this order.

**Excluded workouts stay excluded.** A person can exclude a workout, so that it counts nowhere. If the
watch's copy was excluded, your copy of that session is excluded too, also when you send it later. The API
does not tell you: the answer is the same as for any other workout.

What to expect at the edges:

- A session that overlaps the watch by half or less stays a workout of its own, and then both count. The
  person can join them on the workout's page with **Merge with another workout**, and undo that there.
- One long session that spans two watch workouts joins all three into one.
- If the copies end on different sides of midnight, it is one workout, on the day of the copy that decides.

If your app also writes its workouts to Health Connect, that copy can rank as high as the watch. Advise your
users to turn that off, or to put the watch first under **Settings -> Sources**.

## What an agent reads

The person connects an AI agent to haelan's MCP server with a token of its own, under
**Settings -> AI access**. What your app sent is in these tools:

- [`get_strength_sessions`](../TOOLS.md#get_strength_sessions): the workouts with sets in a period, with
  totals per exercise.
- [`get_exercise_history`](../TOOLS.md#get_exercise_history): one exercise over time, with the best set of
  each workout and of the whole period.
- [`get_workouts`](../TOOLS.md#get_workouts): every workout in a period, also those without sets.
- [`get_workout`](../TOOLS.md#get_workout): one workout in full, with heart rate and sets together.

Total kg is kg times reps. The best set is the heaviest, then the one with the most reps, then the longest.
Histories of two apps are kept apart, also for an exercise with the same name. Names, titles and notes
reach the agent marked as untrusted text, so do not use them for instructions to it.

On the website your workout is on the Activity page like any other. Its own page shows the exercises and
sets, with the notes, the totals and the best sets, and names your app as their source.

## Writing an adapter

An adapter reads from one app and sends to this API. It can be written in any language and live in its own
repository. [`adapters/opengym/src`](../adapters/opengym/src) is a complete example without dependencies:
[`translate.ts`](../adapters/opengym/src/translate.ts) turns the app's format into this one, and
[`sync.ts`](../adapters/opengym/src/sync.ts) decides what to send and when.

A round that works:

1. **Check both ends.** Call `/me` at the start, and log the source name the workouts will get.
2. **Read the app's workouts.** Leave out one that is still going on, and one without a real start and end.
3. **Translate.** Keep the app's own ids for workouts and exercises. If an id has characters that are not
   allowed, replace them in a way that always gives the same result and never the same one twice.
4. **Send what is new or changed**, in batches of 100 or so. Remember a fingerprint of each workout you
   sent, such as a hash of its JSON. Keep this memory per `sourceName` from `/me`: under another name
   haelan has none of these workouts, so start with an empty memory.
5. **Delete what is gone**, from the ids that you sent yourself. Gone means that the id is no longer in the
   app's own list. A workout that you left out in step 2, or that haelan refused, is not gone. If the
   request to the app failed or its answer holds no list, delete nothing. A real list with nothing in it
   means that the person deleted everything.

And when something goes wrong:

- **One wrong workout refuses the whole batch.** Read the number in `workouts[n]` from the message, leave
  that workout out, log it, and send the rest again. Remember its fingerprint too, and try it again only
  when it changes. If an earlier version was accepted, that one stays in haelan.
- **On 401, stop sending** and tell the user. A new attempt with the same token does not help.
- **On 503, 500 or no answer**, try again in the next round.
- **On 413**, halve the batch.
- **Do not follow redirects.** Many clients turn a redirected `POST` into a `GET` and lose the body. Tell
  the user to set the address the redirect points to.
- **Allow a long timeout**, such as two minutes. haelan stores the workouts and recalculates days for about
  a second before it answers. It does the rest later, oldest days first, so after a large batch a figure
  can lag behind for a while.
- **Send everything again now and then**, once a day for example. If haelan was restored from a backup,
  newer workouts are missing there while your adapter believes they were sent. Unchanged ones cost little.
  A workout that was deleted after that backup comes back. To prevent that, remember the ids you deleted
  and delete them again in the same round, unless the app has them again.
- **Never log the token.**

Before you share it, try this list against an instance with
[made-up data](../README.md#try-it-without-a-google-account):

- Two rounds in a row: the second one sends nothing, or answers `"changed":0`.
- A correction in the app reaches haelan, and so does a deletion.
- A workout that loses its end time in the app is not deleted from haelan.
- A set with left and right counts as one set, and a weight in lb arrives in kg.
- A wrong token gives a clear message and does not make the adapter crash or keep trying.
- With one workout that haelan refuses, the others still arrive.
