# Hælan for Android

The companion app: it reads Health Connect on the phone and uploads what it finds to a
Hælan instance, with no Google Cloud project. Launcher label **Hælan**; `applicationId`
`com.haelan.android` (plus `.debug` on review builds, so both install side by side).

After sign-in the app shows five tabs: Dashboard, Sleep, Recovery, Activity and More. The Dashboard
shows one day from the same server payload as the web dashboard: recovery and a tile for each other
figure, with a swipe, a row of days and a month calendar to reach an earlier day, and a `+` that
opens the log sheet when quick logging is switched on for the person. More leads to Body age,
Health, Weight, Nutrition, Logbook and Records, the phone's own sync, the status of every source,
the settings and sign-out. `PAGES` in `app/Pages.kt` lists the native pages. Any other route, such
as the status, the settings and the full page behind a native one, shows that page of the web app
inside the app, already signed in. The answers behind the native pages are kept on the phone,
encrypted, and shown with the time they were fetched when the instance cannot be reached.

## Build

A fresh clone is enough: JDK 17 (the JBR inside Android Studio works), the Android SDK, and Node
with `pnpm` at the repository root for the token palette and sizes. Android Studio opens this directory as
a Gradle project, and nothing here needs the IDE.

```
pnpm install                                 # repository root, once per clone
pnpm --filter @haelan/tokens build:android   # palette and sizes, into app/build/haelan-tokens
cd apps/android
./gradlew assembleDebug                      # gradlew.bat on Windows
```

The token step is mandatory: the build fails with the command to run when the generated
resources are missing, because an Android build must not need a Node toolchain. With no
machine-local SDK path, point `JAVA_HOME` at the Studio JBR and `ANDROID_HOME` at the SDK, or
write `sdk.dir` into `local.properties`, which is git-ignored.

Two more targets, neither needing a device or an emulator:

```
./gradlew testDebugUnitTest   # the unit tests, on the JVM
./gradlew lintDebug           # NewApi and missing translations: a red build, not a warning
```

The APK lands at `app/build/outputs/apk/debug/haelan-android-debug.apk`. Copy it to the phone and
open it, or `adb install -r` it. A debug build is signed with the debug key, so it needs no
keystore and none of the release variables below. The phone needs Android 8.0 (API 26) and an ARM
processor. Health Connect is part of the platform only from Android 14: below that the app says it
is not available rather than reading an empty history.

## The shrunk build

R8 leaves out of a release what the app does not use, of the libraries and of the resources, and
shortens the names that are left. A debug build has none of that, so what R8 breaks shows in a
release only. `./gradlew assembleShrunk` builds the release with the debug key; it has the release's
`applicationId`, so it cannot be installed beside or over the real app.

- `app/proguard-rules.pro` holds the rules of the app itself. The libraries bring their own.
- The emulator tests run in CI on this build:
  `./gradlew emulatorShrunkAndroidTest -Phaelan.testBuildType=shrunk`. Without the property they
  run on the debug build. With it the app also keeps what the tests call, which Gradle works out
  from the tests, and what `app/proguard-rules-tests.pro` adds.
- `scripts/check-android-update.mjs` updates a published version to this build by touch alone, so
  there the app keeps nothing for a test. CI runs it too.
- No test reads from Health Connect, which the emulators do not have. Only a phone shows that.
- Each release carries `haelan-<version>-mapping.txt.gz`. Unpacked, it turns the names in a crash
  report back with `retrace` from the SDK's command-line tools: `retrace mapping.txt crash.txt`.

## The streets under a route

`workout/StreetMap.kt` draws them with [MapLibre Native](https://github.com/maplibre/maplibre-native),
when the instance's admin allows it, as a still picture. Its style is the website's:
`res/raw/map_style.json` is written from `apps/web/src/pages/activity/basemap.ts` by
`pnpm test android-map-style -u`, and the same test fails when the two differ.

- MapLibre has native code for every processor. A release has it for `arm64-v8a` and `armeabi-v7a`
  only, and the release workflow refuses an APK with another. So a release does not install on an x86
  device that cannot run ARM apps. The debug and the shrunk build have `x86_64` as well, for the
  emulators.
- The library gets an HTTP client that reaches `tiles.openfreemap.org` and nothing else, writes
  nothing to the log, and does not get the location permissions its own manifest asks for.
- The emulator tests answer the tiles themselves, with a town that does not exist. Its names are not
  in their pictures: the emulator's graphics draw no text of MapLibre's over OpenGL
  ([maplibre-native#3648](https://github.com/maplibre/maplibre-native/issues/3648)). To see them, build
  once with `android-sdk-vulkan` in the place of `android-sdk-opengl`.
- [`NOTICES.md`](NOTICES.md) has MapLibre's licence.

## Signing a release

The key never enters the repository. The build reads four values, environment first and a
local `.env` file second:

```
HAELAN_KEYSTORE_BASE64
HAELAN_KEYSTORE_PASSWORD
HAELAN_KEY_ALIAS
HAELAN_KEY_PASSWORD
```

Copy `.env.example` to `.env` and fill it in. That file is git-ignored and must stay that
way: it holds the key in plain text, for one machine only. CI passes the same four values
as environment variables instead. A release build with neither fails before packaging and
names what is missing; debug builds need none of this.

Minting the real key is the owner's job, once, before the first release: `.env.example`
names the four values, kept as repository secrets for CI and backed up with the key file in
two places. A lost key cannot be replaced, only abandoned: Android refuses an update signed
with a different key, and every installed copy would need a reinstall, losing what the app
keeps locally.

## Distribution

No Google Play listing. Each release tagged `android-v<version>` carries a signed APK, and
Obtainium is the update path: add this repository and new versions arrive on their own. The button
in the repository's own README carries the right settings, including the release filter, so nothing
has to be typed into a menu.

Two costs come with this path, stated rather than glossed:

- Installing the APK means installing from an unknown source, and Android asks for confirmation
  before it proceeds.
- Without Obtainium there are no automatic updates. A pull request build is not an update channel
  either: workflow artifacts expire after 90 days and exist for review, while the release
  attachment is the distribution.

No Play listing also means no health apps declaration and no review, which is part of what makes
this path attractive.

The tag is the authority. Retagging or deleting an `android-v` tag lets a lower version code ship
afterwards, and Android refuses that as a downgrade on every phone that already has the app. There
is no recovery but a higher version.

## Pairing a phone to a person

On the instance side, the setup wizard asks the admin where their data comes from: Google, the
app or both. Everybody else joins through an invite and chooses for themselves. On the phone side, install the APK, type
the server's address and sign in with username and password. Whoever chose the app is then asked for
the Health Connect read permissions, and the first sync starts; for everybody else both wait under
More, Phone sync.

## Traffic

On a home network the traffic is cleartext HTTP by default, session cookie included, and
that is said here on purpose. It matches the project's non-goals: no Play review, no
accounts anywhere else, nothing to intercept past the LAN.

Encryption is not something the app adds; it follows the address that is typed. Put the
instance behind a TLS terminating proxy, or on Tailscale whose names carry a real
certificate, type an `https` address at login, and everything travels encrypted with
nothing to change in the app. The phone trusts the system anchors only, so a self-signed
certificate is refused rather than worked around.
