# What each page shows

Dashboard, Records, Activity, Sleep, Recovery, Body age, Health, Weight, Nutrition and Logbook, plus
a page for every night and every workout. You can look around in the
[demo](https://bardesss.github.io/haelan/demo/).

## What "usual" means

A figure is compared with your own earlier figures, never with other people's. Body age is the one
exception. Which earlier figures depends on the page:

- **Dashboard and a night's page**: your own last 60 days. The recovery index keeps that 60 day
  baseline wherever it appears.
- **A workout's page**: your earlier workouts of the same type.
- **Sleep, Activity, Recovery, Health and Nutrition**: a period against the ones before it. A week
  against the twelve weeks before, a month against the twelve months before, three months against the
  four quarters before, and a year against the previous year's four quarters, since one year has no
  spread of its own.

An earlier period counts only when at least 70% of its days have data. On Nutrition, a day that looks
partly logged is not one of them. A baseline from too few days is marked as thin.

## Pages with a period

Sleep, Activity, Recovery and Health read a week, a month, three months or a year. Each figure is the
period's average, or its total where a sum means something, set against its usual, with the verdict in
words: how many days were usual, lower or higher, the longest night or busiest day, and the change
against the period before. On three months and a year the charts draw one point per week.

The website's periods are calendar ones. The same server routes (`/api/v1/p/<person>/<page>/period`, for
these pages, Weight and Nutrition) also answer periods that count back from a day, for a client that asks:

| `range` | Days | Compared with |
|---|---|---|
| `week` | Monday to Sunday around `anchor` | the 12 weeks before |
| `month` | the month of `anchor` | the 12 months before |
| `3months` | the month of `anchor` and the two before it | the 4 quarters before |
| `year` | the year of `anchor` | the previous year's 4 quarters |
| `7days`, `30days` | that many days, `anchor` the last | the 12 windows of that length before |
| `90days` | 90 days, `anchor` the last | the 4 windows of 90 days before |
| `12months` | 12 months, `anchor` the last day | the 4 windows of 90 days before |

A range that counts back gets no verdict on fewer than three days of data; a calendar one has that rule
only while it is still running. Weight has its own rule for too few weigh-ins, and gives no usual for
`year` and `12months`. Weeks in `90days` and `12months` are counted back from the last day that counts,
so the oldest can be short.

## Dashboard

Last night, recovery, today so far and the week, each against your usual, with arrows and a calendar
to step back to an earlier day. An optional **Log** button (off until you switch it on under
**Settings -> You**) records how the day felt, what happened and a note.

**Worth noting** is a line above the cards on a day when something stands out, and is absent on an
ordinary day. It names:

- a blood oxygen reading well below your usual, or a skin temperature well above or below it: more than
  twice as far as your days usually vary
- a clear new record, when the one it beats had stood for 30 days
- a weigh-in that turned your weight up or down, or the first one in a week or more

Each item opens the page that says more. The line says what stands out, not whether it is good or bad.

## Sleep, and a night

Sleep shows time asleep, the stages and their shares, naps, the schedule with weekdays against
weekends, the sleep balance and the mornings after.

A night's page sets time asleep, efficiency, deep sleep, REM and bedtime against their usual ranges,
and draws the stages on one time axis with heart rate, HRV and SpO2. It says when the first deep sleep
and the first REM began, how many cycles the night held and how far the sleeping heart rate dipped
below that day's resting heart rate. The morning after opens with one sentence naming what sat outside
its usual overnight. Each recording the night was put together from can be left out on its own.

## Activity, and a workout

Activity shows steps, active minutes, distance, floors and active energy, the intensity split, zone
minutes, the workouts with each type's count against its usual, cardio load and the VO2 max trend. On
three months and a year it adds a heatmap of each day's steps.

A workout's page follows the sport: pace for a run or walk, speed for a ride, pace per 100 m for a
swim, with cadence and running form only where they mean something. Heart rate runs through the
session with the pace or speed and cadence beneath it. Heart rate recovery is read one and two minutes
after the end, and the night before sits beside the night after. A workout recorded with a GPS route
is also set against earlier times on the same route, and a run names its fastest 1 km, mile and 5 km.
A workout that a connected app logged sets for lists its exercises and sets, with totals and best sets.

## Recovery

The recovery index against its usual, with the measure that moved it most. Resting heart rate, HRV and
breathing rate follow, then HRV's seven-day average against its usual week, with the stretches it
spent on one side, and the daily heart rate range. The page ends with how the index is worked out.

## Body age

Your calendar age, moved by five factors: VO2 max, resting heart rate, moderate-to-vigorous minutes,
how regular your bedtime is, and strength training. The page shows how many years each one adds or
takes away, how the sum is made and which studies it rests on. It is an estimate from published
associations, not a measurement. It needs your birthday and sex, under **Settings -> You**.

A workout counts as strength training by its type, by the sets a connected app sent for it, or because
you marked it on its own page. Warm-up sets alone do not count. Sets do not make a run, a walk, a ride,
a swim or another endurance sport count: that is up to you, and its page lets you mark it when it has
sets. A run, a walk, a ride or a swim without sets cannot be marked. A workout that counts and was not
strength training can be told not to, on the same page. A workout with a general type or none, and no
work sets, asks there whether it was strength training; the body age leads to the latest one without an
answer, and stops asking about it after a yes or a no. Every answer is listed under
**Settings -> Corrections**, and removing it there leaves the choice to the type and the sets again.

## Health

How many of five vitals are outside their usual, and which: resting heart rate, HRV, breathing rate,
blood oxygen and skin temperature. The count per day is set against your own usual count. The page
also draws the daily oxygen range, and lists blood glucose, body temperature, ECG results and rhythm
alerts without a verdict.

## Weight

A line through your weigh-ins that smooths the day-to-day swings, and whether it is changing: steady
means the change is no bigger than your own swings can explain. Below it are what your weight is made
of, every year and every weigh-in. The page calls no change good or bad.

## Nutrition

The food and drinks you logged, set against your own usual: the calories you ate, the split between
protein, carbs and fat, the meals, the drinks, the other nutrients your food app sends, and a food log
that opens on what you ate, by meal. Today shows what you logged so far and counts once it is over. A
day with far fewer calories than you usually log is drawn striped and left out of the averages, until
you say it was complete. The page sets no target and calls no amount good or bad.

The household behind haelan does not log food, so this page was built and tried on made-up entries,
and nobody has seen a real one in it yet. If you do log what you eat, feedback or a pull request is
welcome. Food comes from Google Health, and from Health Connect through the Android app 0.14.0 or
later on an instance of 2.27.0 or later.

## Records

Everything on record rather than a period: the newest record and how it came to be, your best days,
weeks and months, a card per sport with its longest, furthest and fastest sessions, milestones, and an
Eddington number for your steps. The fastest times go from a run's fastest kilometre to its marathon,
and to 100 km for a ride. A record opens on your three best and how it grew.

A treadmill or an indoor bike never sets a distance or speed record, and neither does a distance
estimated from a phone's own readings.

## Logbook

How a day felt, what happened (illness, travel, alcohol, caffeine or a kind you name yourself) and a
note, for today or any earlier day. It draws the last 4 weeks as one picture and lists every logged
day, with a search and a way to change it.

## Sources

**Settings -> Sources** has one row per device or app. haelan puts sources together when they are the
same device under slightly different names, which happens when a watch reports through both Google and
the phone, or when Health Connect gives a phone a new code. A row says how many days it reported and
when last. Its name, its place in the order and whether it shows in the status panel hold for everything
in it.

The order decides which one counts when two report the same thing on the same day. Moving a row
recalculates the days where they disagreed. Open a row to see the sources in it, and take one out when
it does not belong there; you can put it back. When haelan keeps two rows for one device, open one of
them, choose **Merge with…** and pick the other; the row you opened keeps its name and its place.
Nothing of this changes what was fetched.

An app, and what you typed into it by hand, stay two rows, so you can rank them apart.

## Corrections

A reading, a day, a night, a workout, a weigh-in, a food or a drink can be left out by hand. The
correction is applied when the figures are worked out; the archived original is never changed. Remove
the correction, under **Settings -> Corrections**, and the original value is back. A food that Google
sends without an ID of its own can only be left out with its whole day. There is no such control for
height, which no page shows.

### What you delete in Google Health

When you delete a food, drink, workout, night, weight, body fat or height entry from the last 7 days in
Google Health, it leaves haelan at the next sync. haelan first asks Google about that entry, and keeps
it when the answer is not clear, or when it has no other entry of the same kind from the same source to
check Google's answers with. Older entries that you delete there stay in haelan, and so do ECGs. The
original answer from Google remains in the archive.
