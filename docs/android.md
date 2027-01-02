# The Android app

The app reads Health Connect on your phone and sends the readings to your haelan instance. It never
writes to Health Connect. How to install it is in
[the README](../README.md#the-android-companion-app); how to build it is in
[`apps/android/README.md`](../apps/android/README.md).

## Without Google

A household can use only the app, with no Google Cloud project. In the setup wizard, tick
**Android app** and leave **Google** off. It is a smaller path:

- Android only. Somebody with an iPhone still needs a Google client.
- No ECG and no irregular rhythm alerts. Health Connect has neither.
- No daily summaries. Sleep temperature, zone minutes and the day's breathing rate are worked out on
  Google's servers. The night's breathing rate still comes from the phone.
- About 30 days of history at the start, and nothing further back.
- Only what other apps have written to Health Connect.
- Syncing depends on the phone. Battery saving can cause gaps; **Phone sync** in More says when data was last sent.

[Google Health and Health Connect compared](sources.md) lists every kind of data side by side.

## Finding your way

The bar at the bottom has the five tabs of the website on a phone: Dashboard, Sleep, Recovery,
Activity and More. Each tab keeps its place while you look at another, and pressing the open one
again takes you back to its start. More leads to the other pages, the phone's own sync, the status of
your sources, the settings and signing out. A dot on it means a source or the phone's sync has a
problem.

## The pages on the phone

The app needs Android 8.0 or later on an ARM processor, which nearly every phone has. A device with an
Intel or AMD processor, such as some Chromebooks, can install it only when it can also run ARM apps.

Dashboard, Sleep, Recovery, Activity, a single activity, Health, Weight, Body age, Nutrition,
Logbook and Records are the app's own pages: the figures and a small picture of each, about one
screen a page. Tapping something opens more of it. For all the detail, a page links to the website's
page, which opens inside the app, already signed in. So do the status of your sources and the
settings.

The dashboard shows one day: recovery first, then tiles for sleep, steps, heart rate, active minutes
and, when there is one, body age and a workout. Swipe, tap a day in the row at the top or use the
calendar to see an earlier day. On a day when something stands out, a row under the recovery score
names it: a reading far from your usual, a new record or a change in your weight. Tap it for all
there is. [What each page shows](pages.md#dashboard) says when.

A page opens at once on the last figures it saw, kept encrypted on the phone. It asks for new ones
when you pull, come back to it, finish a sync or pass midnight. When the instance cannot be reached,
it says since when it is showing what it shows.

The `+` opens the same log panel as on the web, when logging is switched on for you.

The dashboard needs an instance of 2.13.0 or later, and says so on an older one; what is worth
noting needs 2.30.0. The other pages are made for 2.32.0 or later. Where an older instance cannot
answer them, the app shows the website's page instead.

## Sending your data

**Phone sync** in More says when your data was last sent, sends it now, and shows the one thing to
do when something is in the way, such as a permission Health Connect still has to give. **What to
sync** there has a switch for every kind of data. **Sync Health API** asks the instance to fetch
your Google data now, for a household that connects Google as well.

## One workout, whichever device sent it

A watch that syncs to both Google and Health Connect sends every workout twice. haelan shows the two
as one workout: the copy from the source you ranked first, with any figure it lacks taken from the
other.

When only the phone has sent a workout so far, its figures are filled from the phone's own readings:
steps, distance, energy, average heart rate, the heart rate zones, and a pace or speed over the
elapsed time, since the phone's copy carries no pauses. Each filled figure says so. Google's figures
take over as soon as its copy arrives, and a filled distance never sets a record.

When an app such as openGym sent the sets of a workout, the page of that workout lists its exercises:
how many sets, and the best one. Warm-ups are not counted. **All figures** opens the website for the rest.

## Workout routes

Google's API can say that a route was recorded, but returns none of its points. Only the phone sends
the route itself. Health Connect asks for permission for routes separately, and a route you did not
allow does not arrive.

A route is the most identifying thing haelan stores. The app and the website draw it as a plain line,
with no request leaving your network, and no AI tool returns one.

If you want streets under the line, an admin can turn on **Settings -> This server -> Map under
routes**. The website and the app then fetch map tiles from [OpenFreeMap](https://openfreemap.org), whose map
data comes from OpenStreetMap. OpenFreeMap sees the coordinates of every route it draws, including
where each one starts and ends, which is usually home. It is off by default, and switching it back
off stops it, on the website also in a tab that is still open.

The app asks the instance for that setting each time you open an activity or come back to it, and an
instance it cannot reach counts as off. Its map is a still picture; **All figures** opens the website's page, where you
can move it. Without a connection, or when the tiles do not come, you see the plain line. The tiles
stay in the app's cache for the next time, are in no backup, and go when you sign out.
