# Upgrading

How to do it is in [the README](../README.md#upgrading). This page says what an upgrade can cost.

## Most upgrades cost nothing

The database updates itself in moments when the new version starts. You can skip versions.

## Some recalculate your history

haelan keeps what it fetched, and works out everything you see from that. When a release changes how
that is done, the first start afterwards works out every person's figures again from the archive, so
that old and new days follow the same rules. Nothing is fetched again.

These releases do that. If you skip several of them, it still happens only once.

| Release | What changed |
|---|---|
| 1.6.0 | Workouts carry splits, pauses, moving time and their own name |
| 1.16.0 | Cardio load |
| 1.19.0 | Activity levels are split by heart rate zone |
| 2.23.0 | Zone minutes and cardio load on days with only phone data |
| 2.24.0 | Zone minutes count each minute once; nights split at midnight and nights with a clock change are filed right |
| 2.25.0 | An ECG that came without a result is listed on the Health page |
| 2.26.0 | A sauna or a train journey no longer counts as a workout |
| 2.27.0 | Logged food becomes readable |

## How long it takes

That depends on how much history you have, not on what changed. It has been timed once: 11 minutes and
36 seconds, for one person with 741 days and 1.6 million stored readings. The same instance later held
2.1 million, which would take a little over 15 minutes at the same speed. That second figure is worked
out, not measured. Less history takes less time; a slower disk takes more.

While it runs, haelan can be reached. It does one person at a time, and that person's new readings wait
until it is done. If it fails for somebody, they keep the figures they had, their sync stays paused,
and the next start tries again.

After it, the database file can hold a lot of empty space. haelan gives that back at the next start,
when more than a fifth of the file and more than 64 MB is empty and the disk has room for a second
copy. The one time it was measured, that took 21 seconds and freed 645 MB; haelan does not answer
during those seconds. **Settings -> This server -> Storage** does the same on request.

## Knowing there is a new version

haelan does not check by itself, because that would contact somebody you did not ask it to contact.

An admin can turn it on under **Settings -> This server -> Updates**. The server then asks
`api.github.com` for the newest release of this repository once every six hours, for everybody on the
instance. The request carries no version, no identifier and nothing about your household; GitHub sees
that somebody at your address asked. Your browser never talks to GitHub. A server that cannot reach
GitHub says so and tries again after a quarter of an hour. Switched off, it asks nothing and shows no
earlier answer.
