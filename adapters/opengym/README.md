# openGym to Haelan

Copies the strength workouts you log in [openGym](https://github.com/DuarteSantos8/openGym) to
[Haelan](https://github.com/bardesss/haelan), a health dashboard you host yourself. Haelan lays the sets
over the workout your watch recorded, so your heart rate and your sets become one workout. An AI coach
can read both through Haelan's MCP server.

The adapter only reads from openGym. It looks for changes every five minutes, and it also passes on
corrections and deletions.

## What you need

- An openGym **server**, 1.4.5 or newer, with API tokens on (the default). openGym on a phone without a
  server has nothing to read from.
- Haelan 2.36 or newer.
- Docker, on any machine that can reach both.

## Setting it up

In Haelan, **Settings, Connected apps, Set up openGym** takes you through these steps and fills in the two
files for you. By hand it goes like this:

1. In openGym, go to **Settings, Integrations, API tokens** and make a token with **Workouts** set to
   **See** and everything else off. It lasts 90 days unless you choose otherwise.
2. In Haelan, go to **Settings, Connected apps** and make a token for the app `openGym`.
3. Put this in a `compose.yaml`, with your own addresses and time zone:

   ```yaml
   services:
     haelan-opengym:
       image: ghcr.io/bardesss/haelan-opengym:latest
       restart: unless-stopped
       environment:
         OPENGYM_URL: https://gym.example.com
         OPENGYM_TOKEN: ${OPENGYM_TOKEN}
         HAELAN_URL: https://haelan.example.com
         HAELAN_TOKEN: ${HAELAN_TOKEN}
         TZ: Europe/Amsterdam
       volumes: ['haelan-opengym:/data']
   volumes:
     haelan-opengym:
   ```

4. Put both tokens in a file named `.env` beside it:

   ```
   OPENGYM_TOKEN=ogt_...
   HAELAN_TOKEN=...
   ```

5. Start it with `docker compose up -d` and look at `docker compose logs`. The first round sends your
   whole history:

   ```
   connected: workouts of openGym go to Haelan as openGym
   sent 214 workouts, 214 new or changed in Haelan, 0 deleted
   ```

Does openGym also write your workouts to Health Connect? Haelan then gets the same session twice from
openGym. It still counts as one workout, but turn that off in openGym, or put your watch first on
Haelan's Sources page, so that the watch decides the start and end.

## Settings

| Variable | Default | |
|---|---|---|
| `OPENGYM_URL` | | The address you open openGym at |
| `OPENGYM_TOKEN` | | The token from step 1 |
| `HAELAN_URL` | | The address you open Haelan at |
| `HAELAN_TOKEN` | | The token from step 2 |
| `INTERVAL_MINUTES` | `5` | How often to look, from 1 to 1440 |
| `TZ` | `UTC` | The time zone of older workouts, which do not name one |

## What is sent

| In openGym | In Haelan |
|---|---|
| Weights in lb | Kg, rounded to 10 grams |
| Left and right | Two rows of one set, each with its own weight and reps |
| A drop set | The set, and a row marked `drop` for each weight drop |
| Rest-pause and cluster sets | One set with the total reps |
| A set to failure without a rating | RIR 0, as openGym reads it |
| Body weight, or no weight entered | No weight |
| An assistance machine | No weight, because the number is help and not load. The help is in the note of the exercise |
| Dumbbells | The weight as you logged it, whether that was one or both |

These are not sent:

- sets you did not tick, and a workout that is still going on
- cardio, which your watch already covers
- sets with only a distance, such as a farmer's walk in metres
- workouts without a start and end time, which some imports have, or without an id

The log says how many were left out. When Haelan refuses a workout, the log names it with the reason and
the others are still sent.

## Good to know

- **Keep the volume.** It holds which workouts were sent, and only those can be deleted from Haelan. If
  it is lost, everything is sent again without doubles, but a workout you deleted in openGym in the
  meantime stays in Haelan.
- **When a token ends**, the container keeps running, shows as `unhealthy` and says which token it is.
  Make a new one, put it in `.env` and run `docker compose up -d`. For Haelan, use the same app name
  again so that your history stays together.
- **An exercise with a number for a name** is newer than this adapter's list. A newer version of the
  adapter corrects the name by itself. Your own exercises always have your names.
- **A workout you change until nothing of it can be sent**, such as one with only cardio left, keeps its
  last sets in Haelan. Delete it in openGym to remove it.
- Everything is sent again once a day. A Haelan restored from a backup is complete again within a day,
  or at once when you restart the adapter. A workout you deleted in openGym after that backup comes back
  in Haelan, and the adapter does not delete it a second time.

## For developers

The adapter has no dependencies and runs its TypeScript directly on Node:
`node --experimental-strip-types src/index.ts`. Its tests run with the rest of the repository, against
Haelan's real server code. `node scripts/update-exercises.mjs <openGym checkout>` renews the list of
exercise names.

The code is under the AGPL v3.0, like Haelan. [NOTICE.md](NOTICE.md) says where the exercise names come
from. This is not a project of openGym.
