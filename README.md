<img src="assets/brand/mark.svg" alt="" width="72" height="72">

# Hælan

**One place for your health and sport data, on your own server.** Your watch, your phone and your
training app do the recording. haelan brings it together, keeps the whole history in one file on your own
disk, and lets an AI agent you choose read it through one MCP server. Data comes in from Google's Health
API, from Health Connect through an Android app, and from [any app that sends its
workouts](#connect-your-own-app). One household per instance, and no telemetry.

**[Open the demo](https://bardesss.github.io/haelan/demo/)**: generated data, no account, nothing to
install.

[![CI](https://github.com/bardesss/haelan/actions/workflows/ci.yml/badge.svg)](https://github.com/bardesss/haelan/actions/workflows/ci.yml)
[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/bardesss/haelan?sort=semver)](https://github.com/bardesss/haelan/releases)
[![Container image](https://img.shields.io/badge/ghcr.io-haelan-blue?logo=docker)](https://github.com/bardesss/haelan/pkgs/container/haelan)
[![Site](https://img.shields.io/badge/site-bardesss.github.io%2Fhaelan-blue)](https://bardesss.github.io/haelan/)

*Hælan* is Old English for "to heal, to make whole", the root of both *heal* and *health*. The
package, the image and the command are all `haelan`.

<!-- Written by `pnpm readme:screenshots` from scripts/screenshots.mjs, the same list the landing
     page is built from. Do not edit between the markers by hand: a test regenerates this and fails
     when it disagrees. -->
<!-- screenshots:start -->
![The Hælan dashboard on a past day, Wednesday 2 September: a line of what is worth noting, a skin temperature well above the usual; the night's time asleep, its sleep stages and the seven nights up to it against your usual, beside a recovery score between resting heart rate and HRV gauges; the day's steps, active minutes, distance, active energy, zone minutes and heart rate, beside the week's totals and averages.](assets/screenshots/dashboard.png)

![The Activity page for August: the month's average daily steps against the usual for a month, with how many days were usual, higher or lower and the busiest day, above active minutes per week, distance, floors and active energy, each against its own usual, and active minutes per day by intensity.](assets/screenshots/activity.png)

<sub>Dashboard and Activity above; [One night](assets/screenshots/night.png),
[One workout](assets/screenshots/workout.png), [Records](assets/screenshots/records.png),
[Recovery](assets/screenshots/recovery.png), [Health](assets/screenshots/health.png),
[Logbook](assets/screenshots/logbook.png) and [Sources](assets/screenshots/sources.png) as well. All
nine show generated data, not anybody's real health history.</sub>
<!-- screenshots:end -->

## What it does

### Ten pages

Dashboard, Records, Activity, Sleep, Recovery, Body age, Health, Weight, Nutrition and Logbook. The
dashboard says how you slept, how recovered you are and how today is going, and names what is worth
noting about the day: a new record, or a skin temperature far from your usual. Every night and every
workout has a page of its own, with its heart rate and, for a workout the phone sent, its route.
[What each page shows](docs/pages.md) goes through them one by one.

### Every figure against your own usual

"96 bpm" says little on its own. haelan sets a reading against your own earlier days and says in
words whether it is usual, higher or lower. When there are too few days to compare with, it says
that too. It describes your data and gives no medical advice.

### Your whole history, kept

Everything haelan fetches is stored as it arrived, in one SQLite file, and stays there when Google
no longer serves it. A new instance fetches the last year minute by minute and up to five years of
daily figures, and keeps every day from then on.

### One row per device

A watch that reports through Google and through the phone, or a phone that got a new code from Health
Connect, is one device in your list, not several. A device haelan does not recognise you merge by hand.
You put your devices in order, and when two report the same thing, the highest one counts.

### Corrections that change nothing underneath

A strap that reports 210 bpm can be left out: a reading, a day, a night, a workout. The original
stays in the archive, and removing the correction brings the value back exactly.

### A household

A few people on one instance, each with their own account, their own sources and their own data. An
admin invites them. In the app nobody sees another person's health data, the admin included; whoever
runs the machine can open the database.

### Twenty-three typed tools for an AI agent

An agent you choose can read one person's data over [MCP](TOOLS.md), and cannot write. Ask it how
your health is doing over any period, or start from one of four ready-made questions. It connects
with a token you create under **Settings -> AI access**, which expires after 30, 90 or 365 days.
Whatever the agent reads goes to the company that runs its model.

The app is in English and Dutch, and follows the language of your browser.

## Written by an AI agent

**Every line of haelan was written by a coding agent, with a human deciding what got built, what got
rejected and what got merged.** You are considering pointing this at your own health record, so you
should know that before you start.

Nothing merges without tests, and every pull request is reviewed by a second agent and by a human.
No security professional has audited it, and it has one household's worth of production use.
[CONTRIBUTING.md](CONTRIBUTING.md#if-you-are-working-with-a-coding-agent) lists the ways this has
gone wrong before.

## Install

You need a machine that stays on, with Docker. Save [`compose.yaml`](compose.yaml) in an empty folder
and start it there:

```
curl -O https://raw.githubusercontent.com/bardesss/haelan/master/compose.yaml
docker compose up -d
```

Open haelan on that machine at `http://localhost:4235`. The setup wizard makes an admin account and
then asks where your data comes from: Google, the Android app or both. Each person in the household
picks their own.

| | Google Health API | Android app (Health Connect) |
|---|---|---|
| You need | A Google Cloud project, made once per household | An Android phone per person |
| History at the start | 1, 2 or 5 years, your choice; the last year of it minute by minute | About 30 days |
| Not included | Workout routes, lean mass, bone mass and body water | ECGs, rhythm alerts, skin temperature, floors and active minutes, among others |

[Google Health and Health Connect compared](docs/sources.md) goes through them one by one.

Other apps can add their workouts later: see [Connect your own app](#connect-your-own-app).

Plan for about 2 GB of disk for one person after two years, most of it backups.
[Storage](docs/storage-and-backups.md) has the measurements.

### Connect Google

Google has no API for creating an OAuth client, so somebody does this once by hand. The wizard takes
you through it one step at a time, with a link to each page and every value to copy.

1. Make a project, or pick an existing one.
2. Switch on the **Google Health API**.
3. Describe the app, for people outside your organisation.
4. Add the eight read-only permissions the wizard lists, also for data you do not want today. One you
   skip now means a second visit later.
5. Publish the app. While it is in testing, Google ends every sign-in after seven days and the sync
   stops.
6. Make a key of type **Web application**, with the one redirect address the wizard shows, and paste
   the client ID and the secret into the wizard.

Then you sign in to Google. Everyone who connects sees a warning that the app is not verified. That
is expected: the app is your own, and verification only matters above 100 users. You can also do the
Google part later.

**Signing in to Google needs `localhost` or an HTTPS address.** Google refuses a plain IP address. On
the machine haelan runs on, `localhost` works. From another device you need
[Tailscale](https://tailscale.com) or a reverse proxy with a certificate. The app has no such rule.

### Proxmox

[`proxmox/`](proxmox) holds a [Community Scripts](https://community-scripts.org) installer that
builds a Debian container without Docker. Run it on the Proxmox VE host:

<!-- x-release-please-start-version -->
```
bash -c "$(curl -fsSL https://raw.githubusercontent.com/bardesss/haelan/v2.38.0/proxmox/ct/haelan.sh)"
```
<!-- x-release-please-end -->

To update, run the same command in the console of the container itself. On the host it creates a
second container. [Proxmox](docs/proxmox.md) says what it installs and how far it has been tested;
reports are welcome in [#232](https://github.com/bardesss/haelan/issues/232).

## The Android companion app

The app reads Health Connect on the phone and sends the readings to your instance. The dashboard,
sleep, recovery, activity, health, weight, body age, nutrition, the logbook and the records each
have a compact page in the app. The settings, the status of your sources and all the detail of a
page open as the website's page inside it. When the instance is out of reach, the app's own pages
show the last figures they saw. Use it instead of Google, or beside it: a workout that arrives both
ways is shown once. It is also the only way a workout's route gets in, because Google's API does not
return one.

<!-- Written by `pnpm readme:screenshots`, like the block at the top. -->
<!-- app-screenshots:start -->
<p>
  <img src="assets/screenshots/android-dashboard.png" width="200" alt="The app's dashboard: a week of days to choose from, a recovery score well below the usual with HRV and resting heart rate, a skin temperature worth noting, last night's time asleep with its stages, and the day's steps beside the six days before it. A button to log something sits over a bar with Dashboard, Sleep, Recovery, Activity and More.">
  <img src="assets/screenshots/android-sleep.png" width="200" alt="Last night in the app: 7 hours 50 minutes asleep, above the usual, beside the six nights before it, then the sleep stages from 23:22 to 07:30 with the time in deep sleep, light sleep, REM and awake, each against its usual range.">
  <img src="assets/screenshots/android-activity.png" width="200" alt="One walk in the app: its route drawn over streets, houses and a park, as it looks once an admin has turned the map on, a pace of 11:55 per kilometre, slower than the usual, beside the walks before it, then distance, time, heart rate and load, each against its usual range.">
  <img src="assets/screenshots/android-logbook.png" width="200" alt="The Logbook in the app: a week of days to choose from, five faces for how the day felt with Good marked, and a chip for each kind of event, such as travel, alcohol and sauna, with Caffeine counted once.">
</p>

<sub>Dashboard, Sleep, One activity and Logbook. All four show generated data, not anybody's real
health history. The streets under a route are off until an admin turns the map on.</sub>
<!-- app-screenshots:end -->

<a href="https://apps.obtainium.imranr.dev/redirect?r=obtainium%3A%2F%2Fapp%2F%7B%22id%22%3A%22com.haelan.android%22%2C%22url%22%3A%22https%3A%2F%2Fgithub.com%2Fbardesss%2Fhaelan%22%2C%22author%22%3A%22bardesss%22%2C%22name%22%3A%22H%C3%A6lan%22%2C%22preferredApkIndex%22%3A0%2C%22additionalSettings%22%3A%22%7B%5C%22includePrereleases%5C%22%3Afalse%2C%5C%22fallbackToOlderReleases%5C%22%3Atrue%2C%5C%22filterReleaseTitlesByRegEx%5C%22%3A%5C%22%5EAndroid%5C%22%2C%5C%22verifyLatestTag%5C%22%3Afalse%7D%22%2C%22overrideSource%22%3A%22GitHub%22%7D">
  <img src="https://raw.githubusercontent.com/ImranR98/Obtainium/main/assets/graphics/badge_obtainium.png"
    alt="Get it on Obtainium" height="54">
</a>

There is no Google Play listing. Every app release carries a signed APK, and
[Obtainium](https://github.com/ImranR98/Obtainium) installs it and keeps it up to date; the button
fills in the right settings. The phone needs Android 8.0 or later and an ARM processor, which nearly
every phone has. Then open the app, grant the
Health Connect permissions, and sign in with the address of your instance and your own username.

[The Android app](docs/android.md) covers routes, workouts that arrive twice and what the phone
cannot send. Building it yourself is in [`apps/android/README.md`](apps/android/README.md).

## Connect your own app

An app that logs workouts can send them to haelan, with exercises, sets, reps and kg. haelan lays them
over what your watch recorded of the same session, so heart rate and sets become one workout. An agent
can then answer questions such as "what did I lift last time?" and "did I lift less after a bad night?".

- **You log in [openGym](https://github.com/DuarteSantos8/openGym):** the
  [openGym adapter](adapters/opengym/README.md) copies your workouts, in a container of its own.
- **You use or build another app:** [Connect your own app](docs/connect.md) describes the API, with an
  example you can send with `curl`, and how to write an adapter. The API is experimental until a second,
  different app uses it.

Each app gets a token of its own under **Settings -> Connected apps**. It can send workouts and cannot
read anything.

## Try it without a Google account

The [demo](https://bardesss.github.io/haelan/demo/) runs in your browser. To run a real instance with
the same kind of made-up data, you need Node 22.14 or later and pnpm:

```
git clone https://github.com/bardesss/haelan.git
cd haelan
pnpm install
pnpm build
node --experimental-strip-types scripts/seed-demo.mjs ./demo-data
HAELAN_DATA_DIR=./demo-data pnpm start
```

Open `http://localhost:4235` and sign in as `demo` with the password `demodemo`. The script writes a
year of data and refuses a directory that already holds a database. The data ends on 6 September
2026, so step back to that day to see a full dashboard.

## Configuration

There is nothing you have to configure. These exist for people who disagree with the defaults:

| Variable | Default | What it is for |
|---|---|---|
| `HAELAN_DATA_DIR` | `/data` | Where the database, the key and the backups live |
| `HAELAN_PORT` | `4235` | The port the server listens on |
| `HAELAN_HOST` | `0.0.0.0` | The address it binds to |
| `HAELAN_ENCRYPTION_KEY` | generated | Holding the key yourself instead of in a file beside the database |

Everything else is in the app, under **Settings**.

The data directory holds `haelan.sqlite` (the database), `instance.key` (the key that decrypts the
stored Google credentials) and `backups/`.

## Upgrading

```
docker compose pull
docker compose up -d
```

Most upgrades take seconds. A release that changes how figures are worked out also recalculates your
history once, from the archive on your own disk. That is minutes rather than seconds, 11 and a half
minutes the one time it was measured. haelan stays reachable, and new readings wait until it is
done. [Upgrading](docs/upgrading.md) lists the releases that do this.

haelan does not look for new versions by itself. An admin can turn that on under **Settings -> This
server -> Updates**.

## Backups, and restoring one

haelan makes a checked copy of its database every day in `backups/`, inside the data directory, and
keeps the newest seven. Under **Settings -> This server -> Backups** you change how many and how
often, make one now, or download the last one. Those copies are on the same disk as the database, so
keep one somewhere else as well.

**A backup does not contain `instance.key`.** It holds your health data, readable to whoever has the
file, but not the key to your Google credentials. Save that key once, apart from the backups:

```
docker compose cp haelan:/data/instance.key .
```

To restore:

1. Stop haelan: `docker compose stop`
2. See which backups there are: `docker compose run --rm haelan ls /data/backups`
3. Put the one you want in place of the database, and delete the two files beside it that belong to
   the old one. If they stay, SQLite applies them to the restored file and damages it.

   ```
   docker compose run --rm haelan sh -c 'cp /data/backups/NAME.sqlite /data/haelan.sqlite && rm -f /data/haelan.sqlite-wal /data/haelan.sqlite-shm'
   ```
4. Start haelan: `docker compose up -d`

Without the original `instance.key` your health data is intact, but you paste the Google client ID
and secret in again and everybody connects Google once more. If you still have the old key, put it
back before you do that, not after:
[Restoring without the key](docs/storage-and-backups.md#restoring-without-the-original-key) says why.

Try it once before you need it.

## If you forget your password

There is no reset link, because haelan sends no email. An admin can set a new password for somebody
else under **Settings -> Household**. If nobody can get in, use the console on the machine itself,
from the folder with `compose.yaml`:

```
docker compose exec haelan node --experimental-strip-types apps/server/src/admin.ts list
docker compose exec haelan node --experimental-strip-types apps/server/src/admin.ts passwd robin
```

`list` shows every account. `passwd` asks for the new password twice, and never takes it as an
argument, where it would stay in your shell history. `unlock robin` only ends a lockout: ten wrong
passwords lock an account for fifteen minutes. While an upgrade is recalculating your history, the
last two say the database is busy and change nothing; try again when it is done.

Without Docker it is the same command, run from the haelan directory with `HAELAN_DATA_DIR` set to
your data directory.

## What leaves your network

haelan talks to Google, to fetch the data of whoever connected it. Three more things can, and all are
off until you turn them on:

- **Updates**: the server asks GitHub for the newest release every six hours. The request says
  nothing about you or your version.
- **Map under routes**: the website and the app fetch map tiles from [OpenFreeMap](https://openfreemap.org), which
  then sees where each route you open starts and ends. That is usually your home.
- **AI access**: an agent you give a token reads your data and passes it to its model.

## Why it is self-hosted

Google caps an unverified OAuth client at 100 users, and verification for health data needs a paid
security assessment. A hosted dashboard therefore stalls at a hundred signups. An instance whose only
users own its OAuth client never meets that cap. The price is that every household brings its own
Google Cloud project, or uses the Android app.

## Non-goals

- A hosted service for many households. It would run into the cap above.
- Being open to the internet. haelan is meant for your own network, reached through a reverse proxy or
  Tailscale.
- Writing data back to Google. haelan only reads.
- Being a training app. Routines, timers and logging sets belong in the app you train with. haelan is for
  what needs data from more than one source.

## More documentation

- [What each page shows](docs/pages.md)
- [Google Health and Health Connect compared](docs/sources.md)
- [The Android app](docs/android.md)
- [Upgrading](docs/upgrading.md), [storage and backups](docs/storage-and-backups.md) and
  [Proxmox](docs/proxmox.md)
- [Tools for an AI agent](TOOLS.md)
- [Connect your own app](docs/connect.md), and the [openGym adapter](adapters/opengym/README.md)
- [Roadmap](ROADMAP.md) and [changelog](CHANGELOG.md)
- [Contributing](CONTRIBUTING.md): development setup, layout, translations and what would be accepted

## License

AGPL-3.0-only, in full in [`LICENSE`](LICENSE). If you run a modified version as a network service,
you have to publish your changes to the people who use it.
