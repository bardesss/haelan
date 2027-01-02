# Changelog

All notable changes to this project are documented in this file.

**This file is generated. Do not edit it.** Release Please rewrites it from the conventional
commit titles that reach master, and a hand-written entry here is overwritten without warning.
Versioning follows [Semantic Versioning](https://semver.org/); see
[CONTRIBUTING.md](CONTRIBUTING.md) for how a title decides the version.

Entries from 1.1.0 and earlier were written by hand and are kept as they were.

## [2.38.0](https://github.com/bardesss/haelan/compare/v2.37.0...v2.38.0) (2027-01-02)


### Features

* **web:** set up the openGym adapter from Connected apps ([#908](https://github.com/bardesss/haelan/issues/908)) ([6606b6e](https://github.com/bardesss/haelan/commit/6606b6eac3ea1c886b90bbbc690ad0eb07001b8f))


### Bug Fixes

* **deps:** give @fastify/static a glob past its open advisories ([#913](https://github.com/bardesss/haelan/issues/913)) ([623550c](https://github.com/bardesss/haelan/commit/623550c2c9ab7bd6fcd1b4e224d33947480c00a9))
* **deps:** pull glob and minimatch past their open advisories ([#907](https://github.com/bardesss/haelan/issues/907)) ([6d10687](https://github.com/bardesss/haelan/commit/6d1068743983b32cc5cc8c31a37bf11f844f4f40))


### Performance Improvements

* **mcp:** leave the $schema line out of the tool list ([#909](https://github.com/bardesss/haelan/issues/909)) ([ab71cf5](https://github.com/bardesss/haelan/commit/ab71cf598f68f82e871d056bd46b33885608c18d))

## [2.37.0](https://github.com/bardesss/haelan/compare/v2.36.0...v2.37.0) (2026-12-29)


### Features

* ask whether a general workout was strength training ([#889](https://github.com/bardesss/haelan/issues/889)) ([35529a8](https://github.com/bardesss/haelan/commit/35529a89fb2def860d70f4d0ce2d6b40745cbda1))
* copy strength workouts from openGym with a separate adapter ([#868](https://github.com/bardesss/haelan/issues/868)) ([2ff5e5d](https://github.com/bardesss/haelan/commit/2ff5e5d751dec1e5a7e38df128369f8ef2c78569))
* let a person say that a workout is not strength training ([#881](https://github.com/bardesss/haelan/issues/881)) ([4d06a83](https://github.com/bardesss/haelan/commit/4d06a833b64e5a7572b07aad074f56912b9331e2))
* merge two workouts by hand and undo it ([#876](https://github.com/bardesss/haelan/issues/876)) ([0b30668](https://github.com/bardesss/haelan/commit/0b30668c0cd8671eb4e8b995c7ea8bac2ed41720))
* show a workout with sets in the public demo ([#890](https://github.com/bardesss/haelan/issues/890)) ([35c8bf9](https://github.com/bardesss/haelan/commit/35c8bf97275f3af9deb3f1c7a1d047b3ef2ccb6a))
* show the exercises and sets on the workout page ([#879](https://github.com/bardesss/haelan/issues/879)) ([594562c](https://github.com/bardesss/haelan/commit/594562cdec169f9b235e24decfb389fa88197a99))
* show the exercises of a workout in the app ([#880](https://github.com/bardesss/haelan/issues/880)) ([30cbcab](https://github.com/bardesss/haelan/commit/30cbcaba7b79a47df9d2f897b16024546d2c25d7))


### Bug Fixes

* exclude the copy of an excluded sauna, so the list and the day agree ([#888](https://github.com/bardesss/haelan/issues/888)) ([bd4fa7f](https://github.com/bardesss/haelan/commit/bd4fa7f015c993fc54d93e31bdfe33189bfebc71))
* keep a workout row whole and as wide as its list ([#896](https://github.com/bardesss/haelan/issues/896)) ([#902](https://github.com/bardesss/haelan/issues/902)) ([c645246](https://github.com/bardesss/haelan/commit/c6452465e42abcaf81e252d91eb02680bb6f460e))
* link only the workouts the demo can open, and mark excluded ones on Activity ([#897](https://github.com/bardesss/haelan/issues/897)) ([4a4ad4d](https://github.com/bardesss/haelan/commit/4a4ad4d107d26eba1969d47ac11752e6d6475b1a))
* list and count a workout alike around an exclusion and around midnight ([#899](https://github.com/bardesss/haelan/issues/899)) ([2be2af9](https://github.com/bardesss/haelan/commit/2be2af92d88b04d2cfcb149acca83862c0db471e))
* list for one device the workouts its figures count, and what is excluded ([#900](https://github.com/bardesss/haelan/issues/900)) ([89f9d71](https://github.com/bardesss/haelan/commit/89f9d717297d2740e909ba58dee2f88308c50470))
* open only recorded nights, days and periods from the demo ([#905](https://github.com/bardesss/haelan/issues/905)) ([957541b](https://github.com/bardesss/haelan/commit/957541b7435b9151f8abb61b258754a4df83fa69))
* open only recorded pages from the demo's workout page ([#892](https://github.com/bardesss/haelan/issues/892)) ([#904](https://github.com/bardesss/haelan/issues/904)) ([222a92c](https://github.com/bardesss/haelan/commit/222a92c2903ca8d8190625fa870ffaedf62cdb40))

## [2.36.0](https://github.com/bardesss/haelan/compare/v2.35.0...v2.36.0) (2026-12-29)


### Features

* connect your own app and let the coach read its sets ([#864](https://github.com/bardesss/haelan/issues/864)) ([70a92f5](https://github.com/bardesss/haelan/commit/70a92f5769bd702cac2a78217013dcf74448c0b7))
* **core:** store workouts with sets from a connected app ([#860](https://github.com/bardesss/haelan/issues/860)) ([4c25ce6](https://github.com/bardesss/haelan/commit/4c25ce6213acc1b1b2403f3a7c0982e4d50604a7))
* count a workout with logged sets as strength training in body age ([#866](https://github.com/bardesss/haelan/issues/866)) ([0bdf772](https://github.com/bardesss/haelan/commit/0bdf7724f163bf1f6059f47e0a8246b19ed2ff4b))

## [2.35.0](https://github.com/bardesss/haelan/compare/v2.34.0...v2.35.0) (2026-12-27)


### Features

* **mcp:** a tool list under half its size, and answers for plain JSON clients ([#834](https://github.com/bardesss/haelan/issues/834)) ([a6a9728](https://github.com/bardesss/haelan/commit/a6a972837693a718cd060808c98f7f144f5931b3))
* **mcp:** compare any two periods, and say when a difference is only a swing ([#841](https://github.com/bardesss/haelan/issues/841)) ([18417dd](https://github.com/bardesss/haelan/commit/18417dd5fd6f6b81c12c160af6d111d61f7510cd))
* **mcp:** figures per week or month, and only the metrics a person has ([#848](https://github.com/bardesss/haelan/issues/848)) ([8958e49](https://github.com/bardesss/haelan/commit/8958e49c0e2bcc83aa4326c15ea1bb38fde0c3f2))
* **mcp:** four ready-made questions about how someone is doing ([#855](https://github.com/bardesss/haelan/issues/855)) ([c9f6103](https://github.com/bardesss/haelan/commit/c9f61036a9ee1ee6d8a7b4a8577c96efd9c00c2c))
* **mcp:** health_review, how someone is doing over any period ([#850](https://github.com/bardesss/haelan/issues/850)) ([435ea27](https://github.com/bardesss/haelan/commit/435ea275ce040e93d8cced09b3cb3dc5cf84a048))
* **mcp:** records, and the days that stood out ([#837](https://github.com/bardesss/haelan/issues/837)) ([f644705](https://github.com/bardesss/haelan/commit/f644705bbc21c8e4df27fd68e6fd570de6262b1f))


### Bug Fixes

* **core:** a day has a bedtime variability only when it has a night of its own ([#854](https://github.com/bardesss/haelan/issues/854)) ([834005c](https://github.com/bardesss/haelan/commit/834005ce5c7f7dae3c19b2de7b90c44039a35c15))
* **mcp:** health_review says when a workout count is not known, and never doubles a small difference ([#853](https://github.com/bardesss/haelan/issues/853)) ([1ac9533](https://github.com/bardesss/haelan/commit/1ac9533bc5762c639bdc56f69a4348d6e22215e5))

## [2.34.0](https://github.com/bardesss/haelan/compare/v2.33.0...v2.34.0) (2026-12-27)


### Features

* **android:** streets under a route ([#828](https://github.com/bardesss/haelan/issues/828)) ([2e15807](https://github.com/bardesss/haelan/commit/2e1580778209855c49c2d1d70217b6a8a96f8314))

## [2.33.0](https://github.com/bardesss/haelan/compare/v2.32.0...v2.33.0) (2026-12-27)


### Features

* **android:** an activity's own page ([#790](https://github.com/bardesss/haelan/issues/790)) ([ab1caa3](https://github.com/bardesss/haelan/commit/ab1caa32bc874373a29d1f60e513ef53cef5807b))
* **android:** Body age ([#789](https://github.com/bardesss/haelan/issues/789)) ([94d3aef](https://github.com/bardesss/haelan/commit/94d3aef580b935f58b0f543a82e85f5f4daf0618))
* **android:** Health ([#788](https://github.com/bardesss/haelan/issues/788)) ([aceebf6](https://github.com/bardesss/haelan/commit/aceebf6f5f460085bdc2298ad0f6c434f7370f57))
* **android:** Logbook ([#808](https://github.com/bardesss/haelan/issues/808)) ([4f90dc3](https://github.com/bardesss/haelan/commit/4f90dc3d9f8876b80bd60c1fa23703899ba75ed6))
* **android:** Nutrition ([#793](https://github.com/bardesss/haelan/issues/793)) ([b85319f](https://github.com/bardesss/haelan/commit/b85319ff5b0806d95f79539d4f4c41fb8a21484f))
* **android:** Records ([#809](https://github.com/bardesss/haelan/issues/809)) ([d185906](https://github.com/bardesss/haelan/commit/d18590656f8d7471b9a097aee4b4a892a435180a))


### Bug Fixes

* **android:** a stored day that is over is not today, and the pages share their helpers ([#823](https://github.com/bardesss/haelan/issues/823)) ([170389b](https://github.com/bardesss/haelan/commit/170389b476aa796ccf00dec0c5e0421b24b27909))
* **server:** keep an activity's heart rate in one line when devices take turns ([#822](https://github.com/bardesss/haelan/issues/822)) ([eab2e45](https://github.com/bardesss/haelan/commit/eab2e4534c51ed79b6354b0a867831d086539707))
* **web:** a read from before signing in leaves no error on a page ([#807](https://github.com/bardesss/haelan/issues/807)) ([890acc4](https://github.com/bardesss/haelan/commit/890acc42388a83016afb55a13ce4805aaff53a3c))

## [2.32.0](https://github.com/bardesss/haelan/compare/v2.31.0...v2.32.0) (2026-12-27)


### Features

* **android:** Activity ([#774](https://github.com/bardesss/haelan/issues/774)) ([82a722a](https://github.com/bardesss/haelan/commit/82a722a6d1ec094f62348538118820753196f510))
* **android:** one app with the five tabs ([#755](https://github.com/bardesss/haelan/issues/755)) ([cc418d6](https://github.com/bardesss/haelan/commit/cc418d6c37025b043f594c3eabf322f281600e8c))
* **android:** Phone sync and what to sync ([#772](https://github.com/bardesss/haelan/issues/772)) ([ad9b74f](https://github.com/bardesss/haelan/commit/ad9b74f1568cea316c270c207d7017d63021124b))
* **android:** Recovery ([#771](https://github.com/bardesss/haelan/issues/771)) ([87147fb](https://github.com/bardesss/haelan/commit/87147fb7462d6f729d9e2218cbb4e4ab5f388e59))
* **android:** shared charts and the heartbeat ([#760](https://github.com/bardesss/haelan/issues/760)) ([8b62d11](https://github.com/bardesss/haelan/commit/8b62d119788b1b69fa420a7aec364bdef5de7d06))
* **android:** sign in, permissions and the first sync ([#776](https://github.com/bardesss/haelan/issues/776)) ([83fcd7d](https://github.com/bardesss/haelan/commit/83fcd7da967ebb05054180fc3a1b7513541827bb))
* **android:** sizes and map colours from the tokens ([#751](https://github.com/bardesss/haelan/issues/751)) ([713778e](https://github.com/bardesss/haelan/commit/713778eba96456e3dad1db26c1f8a66786b2597d))
* **android:** Sleep ([#777](https://github.com/bardesss/haelan/issues/777)) ([dfb5408](https://github.com/bardesss/haelan/commit/dfb5408e31f6f3f86f30106d8301fd8afaed60dd))
* **android:** the new dashboard ([#769](https://github.com/bardesss/haelan/issues/769)) ([c998076](https://github.com/bardesss/haelan/commit/c998076161b89c4a5b8eff58d98fd9b8444c22bf))
* **android:** Weight ([#778](https://github.com/bardesss/haelan/issues/778)) ([4dc59dc](https://github.com/bardesss/haelan/commit/4dc59dc8a4bef576f9adfc2806c6c1a74b0fc74e))
* **android:** yesterday's figures without a connection ([#785](https://github.com/bardesss/haelan/issues/785)) ([772d6ea](https://github.com/bardesss/haelan/commit/772d6ea72af8d0221b1b52a2d725052730fa6209))
* **server:** periods that count back from today ([#759](https://github.com/bardesss/haelan/issues/759)) ([b5f1744](https://github.com/bardesss/haelan/commit/b5f17443480c973ff6dfa922985bff0277197593))
* **server:** the answers a compact app needs ([#757](https://github.com/bardesss/haelan/issues/757)) ([80df069](https://github.com/bardesss/haelan/commit/80df069eab36f4b53aca5f84dfdf9e2dc40967ac))
* **web:** today's distance, energy and zone minutes ([#767](https://github.com/bardesss/haelan/issues/767)) ([01e7614](https://github.com/bardesss/haelan/commit/01e761467f556f17eb64c860bfdde9cead736709))


### Bug Fixes

* **server:** a late refusal no longer signs somebody out ([#786](https://github.com/bardesss/haelan/issues/786)) ([401cfdc](https://github.com/bardesss/haelan/commit/401cfdcea3654d153463ec006565aa0b55a264ff))
* **server:** a year of health sends the breathing rate of a first day ([#794](https://github.com/bardesss/haelan/issues/794)) ([86d68a7](https://github.com/bardesss/haelan/commit/86d68a728e6823c6bf4676e127c8b6764008dd30))
* **server:** count a day's breathing rate the same way everywhere ([#765](https://github.com/bardesss/haelan/issues/765)) ([a92fcf2](https://github.com/bardesss/haelan/commit/a92fcf2381e8eb7c33e67553c678a914cfe4a603))
* **web:** list the breathing rate a day counts ([#770](https://github.com/bardesss/haelan/issues/770)) ([702a1c7](https://github.com/bardesss/haelan/commit/702a1c7da377e184e5e1b78ef4795a0f68457d26))
* **web:** say in the app when a step needs a browser ([#766](https://github.com/bardesss/haelan/issues/766)) ([9de0496](https://github.com/bardesss/haelan/commit/9de0496f467cef312caefc5219503697a52e3129))

## [2.31.0](https://github.com/bardesss/haelan/compare/v2.30.0...v2.31.0) (2026-12-26)


### Features

* a setup wizard that asks one thing at a time ([#745](https://github.com/bardesss/haelan/issues/745)) ([8bee548](https://github.com/bardesss/haelan/commit/8bee548b4c0dcc4694792e66ea2454798ac4a1dc))
* an invite that leads on to connecting, and Google later from Settings ([#747](https://github.com/bardesss/haelan/issues/747)) ([8cd872f](https://github.com/bardesss/haelan/commit/8cd872f80bf73ec81b99f994c1eeb49f7d0f8f61))
* say the common refusals in the reader's language ([#748](https://github.com/bardesss/haelan/issues/748)) ([4e88e70](https://github.com/bardesss/haelan/commit/4e88e70d41d3196961211603d376c512c52eca12))
* **server:** let setup take Google, the phone or both ([#736](https://github.com/bardesss/haelan/issues/736)) ([6f35322](https://github.com/bardesss/haelan/commit/6f353227cd51bf5de59e2932f2ea4ad6c6c3584e))
* **web:** a bar along the bottom of a phone, with More for the rest ([#742](https://github.com/bardesss/haelan/issues/742)) ([6478b33](https://github.com/bardesss/haelan/commit/6478b3310915c0a1c99f51778aee172c55ba0eba))
* **web:** a calmer sign-in page that says when to wait ([#727](https://github.com/bardesss/haelan/issues/727)) ([9392a87](https://github.com/bardesss/haelan/commit/9392a8760bff390455a8f075920d6a8f9ee8a3f3))
* **web:** get the app from the phone steps, and set how far back in Settings ([#734](https://github.com/bardesss/haelan/issues/734)) ([289ce0a](https://github.com/bardesss/haelan/commit/289ce0a9093858ca5543d2be51804cddff252311))
* **web:** say when an address does not exist, and open pages at the top ([#733](https://github.com/bardesss/haelan/issues/733)) ([520fc25](https://github.com/bardesss/haelan/commit/520fc250e6086017acd1a7b1be2349865dd2ca1d))
* **web:** shorter groups in the menu, with Settings at its foot ([#732](https://github.com/bardesss/haelan/issues/732)) ([a3169d6](https://github.com/bardesss/haelan/commit/a3169d62b2ee3540fe6a4c1ea7a9c61cd7b334df))


### Bug Fixes

* **web:** only call a refusal a wrong password when signing in ([#739](https://github.com/bardesss/haelan/issues/739)) ([c4c078d](https://github.com/bardesss/haelan/commit/c4c078d74901c041f730238ece9dd7cdbddc8820))
* **web:** say the right thing on a used invite link ([#750](https://github.com/bardesss/haelan/issues/750)) ([609724a](https://github.com/bardesss/haelan/commit/609724a6f78f691416aae6787451ee1afb467a1e))

## [2.30.0](https://github.com/bardesss/haelan/compare/v2.29.0...v2.30.0) (2026-12-26)


### Features

* **android:** show what is worth noting above the glance's cards ([#695](https://github.com/bardesss/haelan/issues/695)) ([26d3676](https://github.com/bardesss/haelan/commit/26d36765e91d47002b7c75616fde00740590f1ca))
* join sources by hand, and treat a device as one source everywhere ([#709](https://github.com/bardesss/haelan/issues/709)) ([7ddcf05](https://github.com/bardesss/haelan/commit/7ddcf05719b8210cc0323f253a722cc9e12c3b29))
* **server:** send what is worth noting about a day ([#701](https://github.com/bardesss/haelan/issues/701)) ([bae03df](https://github.com/bardesss/haelan/commit/bae03df48816f48a5754f35501440a92f69f8c33))
* **web:** invite somebody again or remove them from the household list ([#691](https://github.com/bardesss/haelan/issues/691)) ([694336c](https://github.com/bardesss/haelan/commit/694336c48abbfae5330f0416c6a270fa250c78ef))
* **web:** settings on one page, each setting a row that says how it stands ([#690](https://github.com/bardesss/haelan/issues/690)) ([960c681](https://github.com/bardesss/haelan/commit/960c681e4209a1754e6aa11a30462e30408bfd1f))
* **web:** show what is worth noting above the dashboard's cards ([#703](https://github.com/bardesss/haelan/issues/703)) ([a94a769](https://github.com/bardesss/haelan/commit/a94a769aecb36aab0143dbe79f1e654e98f21db0))
* **web:** sources grouped by device or app ([#700](https://github.com/bardesss/haelan/issues/700)) ([fe75a7a](https://github.com/bardesss/haelan/commit/fe75a7a3b59dbefb8a08992abb4828be7639ebf8))
* **web:** sources, corrections, what to sync and AI access each have a page under Settings ([#689](https://github.com/bardesss/haelan/issues/689)) ([f17e694](https://github.com/bardesss/haelan/commit/f17e694a920ff752587d45d85fede3d2f7fd8266))
* **web:** your own settings, Google and the phone on Settings, and no Account page ([#692](https://github.com/bardesss/haelan/issues/692)) ([03dc83e](https://github.com/bardesss/haelan/commit/03dc83e3ca13372afdd01bb88f3bbdb22333035b))


### Bug Fixes

* count strength workouts the body age missed ([#688](https://github.com/bardesss/haelan/issues/688)) ([0bab136](https://github.com/bardesss/haelan/commit/0bab136833a28154866a56e440e5372c9b1fcbde))
* **demo:** moving a source, and the default order, stay for the visit ([#702](https://github.com/bardesss/haelan/issues/702)) ([bb8cfd8](https://github.com/bardesss/haelan/commit/bb8cfd86c51e8743ef0dabdf10f1e967a3e24489))
* no two rows with one name after an undo, and sources of one device told apart ([#715](https://github.com/bardesss/haelan/issues/715)) ([e9658e5](https://github.com/bardesss/haelan/commit/e9658e5fbe79b6058e647e37cac00828b47ea358))
* say usual in one Dutch word on the website and in the app, and tidy the app's finished day ([#726](https://github.com/bardesss/haelan/issues/726)) ([30fc90a](https://github.com/bardesss/haelan/commit/30fc90aabf832a9332a4f562c3af3d7030c2a04a))
* **server:** let an admin invite again or remove somebody whose invite expired ([#686](https://github.com/bardesss/haelan/issues/686)) ([ed5d697](https://github.com/bardesss/haelan/commit/ed5d697f76e5c1e7c2a58822611c675d5839a72e))
* **web:** Copy works over plain http, and the Google row says only what is true ([#694](https://github.com/bardesss/haelan/issues/694)) ([f19064e](https://github.com/bardesss/haelan/commit/f19064eb16a602fcab9f1a9940ae68410e1164fa))
* **web:** say when a body age goes down and which months count, and keep chart tooltips on the screen ([#720](https://github.com/bardesss/haelan/issues/720)) ([904e23d](https://github.com/bardesss/haelan/commit/904e23d0d9bcb4c05cce9d13c09d9359ec1b01ca))
* **web:** show a workout's times on a phone, and the range behind the steps pace ([#712](https://github.com/bardesss/haelan/issues/712)) ([b6f4f9c](https://github.com/bardesss/haelan/commit/b6f4f9cdbe0475ba65a97f4299359ea5bb96c8b3))
* **web:** show no password form for an invited person, and correct three texts ([#685](https://github.com/bardesss/haelan/issues/685)) ([73f6781](https://github.com/bardesss/haelan/commit/73f67811dc7e39cca0b8287e946edc4b3a8baaff))
* **web:** stop the period arrow at today, and hyphenate two long Dutch labels ([#717](https://github.com/bardesss/haelan/issues/717)) ([2899d32](https://github.com/bardesss/haelan/commit/2899d32e34752c1f14e9e6a3e19df666879a46b3))

## [2.29.0](https://github.com/bardesss/haelan/compare/v2.28.0...v2.29.0) (2026-12-26)


### Features

* **server:** send the logbook and its last 4 weeks ([#678](https://github.com/bardesss/haelan/issues/678)) ([a036b28](https://github.com/bardesss/haelan/commit/a036b281890d0bc83eb622b40cd479bf15f8c6b1))
* **web:** the Logbook page replaces Notes ([#683](https://github.com/bardesss/haelan/issues/683)) ([a4ab956](https://github.com/bardesss/haelan/commit/a4ab9564208e59c2f7c758a5eae8e06ce164d297))


### Bug Fixes

* refuse a note, mood or correction with a mistyped year ([#682](https://github.com/bardesss/haelan/issues/682)) ([3c4e327](https://github.com/bardesss/haelan/commit/3c4e327934a9824177a248b557e1debc5298f502))
* refuse an event with a mistyped year ([#681](https://github.com/bardesss/haelan/issues/681)) ([db08af7](https://github.com/bardesss/haelan/commit/db08af7df38382976cd7b711fbc9c787b95fa95d))

## [2.28.0](https://github.com/bardesss/haelan/compare/v2.27.0...v2.28.0) (2026-12-25)


### Features

* add best weeks, best months and near misses to Records ([#669](https://github.com/bardesss/haelan/issues/669)) ([d9b615e](https://github.com/bardesss/haelan/commit/d9b615e90ffe178eb14ec3abcc2e00fc67efb4e6))
* **server:** send how every record grew ([#663](https://github.com/bardesss/haelan/issues/663)) ([3a1a921](https://github.com/bardesss/haelan/commit/3a1a92121d3b3a655fd17cfdeaa2a48568e1c568))
* **web:** build the new Records page ([#667](https://github.com/bardesss/haelan/issues/667)) ([f60eda3](https://github.com/bardesss/haelan/commit/f60eda3d166d3c79cc08ba180688232c867f8d56))


### Bug Fixes

* **core:** keep Google's recovery score out of what you logged ([#670](https://github.com/bardesss/haelan/issues/670)) ([fe6decc](https://github.com/bardesss/haelan/commit/fe6decc82160858fe47881209652c0c647aa853c))
* **core:** name the same best on Records and the workout page ([#664](https://github.com/bardesss/haelan/issues/664)) ([f54fbd9](https://github.com/bardesss/haelan/commit/f54fbd9e847d46de9791a3ac5a70207fd67385b6))
* **demo:** open every workout a best week or month lists ([#671](https://github.com/bardesss/haelan/issues/671)) ([3095d93](https://github.com/bardesss/haelan/commit/3095d932f29248d7da4fb0f69220ca1b54828b03))
* **mcp:** list only the events you logged ([#672](https://github.com/bardesss/haelan/issues/672)) ([64f8755](https://github.com/bardesss/haelan/commit/64f875540b8ec50bab2e382f0749d2ed92a114bf))

## [2.27.0](https://github.com/bardesss/haelan/compare/v2.26.0...v2.27.0) (2026-12-25)


### Features

* **android:** send food from Health Connect ([#589](https://github.com/bardesss/haelan/issues/589)) ([eda26e1](https://github.com/bardesss/haelan/commit/eda26e115b583022d34bfb0013936b7257e50523))
* guide people through giving a missing Google permission ([#587](https://github.com/bardesss/haelan/issues/587)) ([1fe0170](https://github.com/bardesss/haelan/commit/1fe01703f7c23e17998dd04b5bbbdf54ec5bdfac))
* say which workout, night or food a correction is about ([#619](https://github.com/bardesss/haelan/issues/619)) ([1e4bb12](https://github.com/bardesss/haelan/commit/1e4bb129a4a32b8bdaed10010022e7c979ce742b))
* **server:** read food and drink over a period ([#588](https://github.com/bardesss/haelan/issues/588)) ([2b34656](https://github.com/bardesss/haelan/commit/2b34656e42850d0526a8fdd3e642694223d7317d))
* store food entries and derive what a day adds up to ([#584](https://github.com/bardesss/haelan/issues/584)) ([2e027b7](https://github.com/bardesss/haelan/commit/2e027b7c6b9b23b11b89cd3328dfd96a1139473d))
* **web:** build the Nutrition page ([#601](https://github.com/bardesss/haelan/issues/601)) ([7c854ac](https://github.com/bardesss/haelan/commit/7c854ac6cff8a2ac5ed5d959a326cf3d5225bded))
* **web:** leave out a drink of today on the Nutrition page ([#629](https://github.com/bardesss/haelan/issues/629)) ([f97bbb2](https://github.com/bardesss/haelan/commit/f97bbb2e71efdda6b1ec3b2d25bbd87d71ffaae0))
* **web:** leave out a single food or drink on the Nutrition page ([#620](https://github.com/bardesss/haelan/issues/620)) ([ad07346](https://github.com/bardesss/haelan/commit/ad0734664dff10162edfc8d5672ce96c4e3e784b))
* **web:** leave out the body fat of a weigh-in on its own ([#621](https://github.com/bardesss/haelan/issues/621)) ([30216d6](https://github.com/bardesss/haelan/commit/30216d61b71d8e16f8edf4069f201dc177edeadf))


### Bug Fixes

* **core:** archive a row without reading every stored reading ([#646](https://github.com/bardesss/haelan/issues/646)) ([93e98a7](https://github.com/bardesss/haelan/commit/93e98a7754c336811c04a0418208d229ab577f28))
* **core:** keep shared heart rate minutes, and rebuild in the order answers were stored ([#636](https://github.com/bardesss/haelan/issues/636)) ([c94608e](https://github.com/bardesss/haelan/commit/c94608e13a0f6526700f8ad1b457ced91ea1101f))
* **core:** keep single readings in the first rebuild after an upgrade ([#661](https://github.com/bardesss/haelan/issues/661)) ([c624a63](https://github.com/bardesss/haelan/commit/c624a63e35755abb50f9356055c8a613f59413b2))
* **core:** keep what Google still has in the first rebuild after an upgrade ([#644](https://github.com/bardesss/haelan/issues/644)) ([ebfa3ba](https://github.com/bardesss/haelan/commit/ebfa3ba9d9496c218ebd0615203b2cc1d3a3bab2))
* **core:** make a rebuild agree with the sync when entries share a reading ([#628](https://github.com/bardesss/haelan/issues/628)) ([0089e0f](https://github.com/bardesss/haelan/commit/0089e0ffe1a7a331e56d85d8fb8c45c0a6af4df0))
* **core:** note which records a deletion took, and replay pages in their order ([#650](https://github.com/bardesss/haelan/issues/650)) ([434987d](https://github.com/bardesss/haelan/commit/434987d2e15c137ef81a9367fd8c84f4d53b4fb7))
* **core:** rebuild deletions in the order they happened ([#647](https://github.com/bardesss/haelan/issues/647)) ([cc3c4c6](https://github.com/bardesss/haelan/commit/cc3c4c69f2afc800d2751930449e4de1f273f10a))
* **core:** try a request to Google once more when it gets no answer ([#616](https://github.com/bardesss/haelan/issues/616)) ([a0e829d](https://github.com/bardesss/haelan/commit/a0e829d82f0b1ae021b173ff7de44b2fb8ff879b))
* keep a correction made on another device from being replaced unseen ([#615](https://github.com/bardesss/haelan/issues/615)) ([e10e628](https://github.com/bardesss/haelan/commit/e10e628151439a1c3535e9beb1c15c2e72b66088))
* remove entries deleted in Google Health ([#610](https://github.com/bardesss/haelan/issues/610)) ([2c8a90b](https://github.com/bardesss/haelan/commit/2c8a90b7536450f5f1fb1af3181ccde4de7be5c9))
* **server:** free the sql_query lock when a query never reaches its process ([#627](https://github.com/bardesss/haelan/issues/627)) ([158cdb6](https://github.com/bardesss/haelan/commit/158cdb632ca95c2904d28e86998633a80824a6ee))
* **server:** give an AI assistant's query its answer when it arrives late ([#659](https://github.com/bardesss/haelan/issues/659)) ([9d545e5](https://github.com/bardesss/haelan/commit/9d545e58833210787d54a8680529a85d7ca90c33))
* **server:** say when the server was too busy to start an SQL query ([#645](https://github.com/bardesss/haelan/issues/645)) ([d30ebd0](https://github.com/bardesss/haelan/commit/d30ebd02c8d36cead882f369efb901502b83ed0a))
* stop asking Google for four data types no app can read ([#586](https://github.com/bardesss/haelan/issues/586)) ([4e13593](https://github.com/bardesss/haelan/commit/4e1359364614b3c6baaf7e3e92549fa193f42721))
* tell two sources with the same name apart ([#592](https://github.com/bardesss/haelan/issues/592)) ([a468a2a](https://github.com/bardesss/haelan/commit/a468a2aab4d3a681d81d4a8d2a9fc3ea7c75b620))
* try again when an answer from Google breaks off halfway ([#612](https://github.com/bardesss/haelan/issues/612)) ([12e2410](https://github.com/bardesss/haelan/commit/12e241095f5d3f5bae3d13b1bdbf07839c501e64))
* **web:** fit a workout's tables beside the menu on a tablet ([#656](https://github.com/bardesss/haelan/issues/656)) ([1d2d505](https://github.com/bardesss/haelan/commit/1d2d5055b223da1e2d84ad210c4338dcd45e0b03))
* **web:** fit the corrections list on a phone ([#623](https://github.com/bardesss/haelan/issues/623)) ([ebc5cdf](https://github.com/bardesss/haelan/commit/ebc5cdff3193841c887c14cb6ec11ef8383f7181))
* **web:** fit the fastest stretches where two cards share a row ([#660](https://github.com/bardesss/haelan/issues/660)) ([af6ad77](https://github.com/bardesss/haelan/commit/af6ad77265b8e30287e55dddc46f39ebf1b9a527))
* **web:** fit the notes list and the wide number tables on a phone ([#639](https://github.com/bardesss/haelan/issues/639)) ([72ca359](https://github.com/bardesss/haelan/commit/72ca359daa1d36114b3a76187d9cd7fc9df49481))
* **web:** give a true reason when the Nutrition page has no average ([#604](https://github.com/bardesss/haelan/issues/604)) ([8a2f258](https://github.com/bardesss/haelan/commit/8a2f258d36b8a19a47692a5ccb89d559d00d434b))
* **web:** keep the keyboard inside the note dialog ([#658](https://github.com/bardesss/haelan/issues/658)) ([2207722](https://github.com/bardesss/haelan/commit/22077226dd95a37e5d1e2a4614f3521f643e136c))
* **web:** keep the note dialog open while it holds unsaved text ([#640](https://github.com/bardesss/haelan/issues/640)) ([ef41d21](https://github.com/bardesss/haelan/commit/ef41d21cfb74357909617ce7407731235a5ef915))
* **web:** make the usual visible, name every correction and fix chart hints ([#624](https://github.com/bardesss/haelan/issues/624)) ([d774b8e](https://github.com/bardesss/haelan/commit/d774b8ed1edfd501a2644ad21200c1fa208308a6))
* **web:** open the day the tooltip shows when tapping a chart ([#638](https://github.com/bardesss/haelan/issues/638)) ([bc0b701](https://github.com/bardesss/haelan/commit/bc0b701bda41250368b09dde70c07684864fea83))
* **web:** write the dates in every chart as the app writes them ([#632](https://github.com/bardesss/haelan/issues/632)) ([8917416](https://github.com/bardesss/haelan/commit/89174162df013ed4e3e19c64b4a736eb92c1db96))

## [2.26.0](https://github.com/bardesss/haelan/compare/v2.25.0...v2.26.0) (2026-12-24)


### Features

* add lean mass, bone mass and body water from the phone ([#573](https://github.com/bardesss/haelan/issues/573)) ([e16f6eb](https://github.com/bardesss/haelan/commit/e16f6eb429e56c9eac5da636780aadf42f8b9fbc))
* give /trend and its MCP tool the Weight page's smoothed weight and body fat ([#569](https://github.com/bardesss/haelan/issues/569)) ([3263807](https://github.com/bardesss/haelan/commit/32638073d2864cf270710bf91ecb612d98add319))
* name every exercise type Google lists, in English and Dutch ([#577](https://github.com/bardesss/haelan/issues/577)) ([085e810](https://github.com/bardesss/haelan/commit/085e810fa5e8eac505f2bb33d27fbb2917ce015c)), refs [#572](https://github.com/bardesss/haelan/issues/572)
* read weight as a line that follows irregular weigh-ins ([#561](https://github.com/bardesss/haelan/issues/561)) ([ed1bdd0](https://github.com/bardesss/haelan/commit/ed1bdd03a22d5e43b568630fa566aba275bb6f6d))
* **web:** rebuild the Weight page around your own change ([#565](https://github.com/bardesss/haelan/issues/565)) ([b6bec26](https://github.com/bardesss/haelan/commit/b6bec26b37a613b794d21a742774e609ace99c9a))


### Bug Fixes

* call a sauna or train journey an activity on its own page ([#581](https://github.com/bardesss/haelan/issues/581)) ([abab95a](https://github.com/bardesss/haelan/commit/abab95a05088f05452520bd211b48e90d4d45353))
* make the Weight comparison, excluded days and strip dots agree with the data ([#571](https://github.com/bardesss/haelan/issues/571)) ([16fd670](https://github.com/bardesss/haelan/commit/16fd670ec3ab317444d2029a83f3c2a2004ab18b))
* stop counting saunas, driving and train travel as workouts ([#580](https://github.com/bardesss/haelan/issues/580)) ([ce75146](https://github.com/bardesss/haelan/commit/ce75146d79a4b5cb82173cff7a94dc3ca9d52991))

## [2.25.0](https://github.com/bardesss/haelan/compare/v2.24.2...v2.25.0) (2026-12-23)


### Features

* ECG results and rhythm alerts on the Health page ([#527](https://github.com/bardesss/haelan/issues/527)) ([3c11259](https://github.com/bardesss/haelan/commit/3c11259f1411c9c70fd87881ed07e678f702e94a))
* mark estimated HRV and oxygen days ([#541](https://github.com/bardesss/haelan/issues/541)) ([088e441](https://github.com/bardesss/haelan/commit/088e441bf70f65f2f9ef1ad78f11367caac1cedc))
* the Health page as a vitals check ([#507](https://github.com/bardesss/haelan/issues/507)) ([92c954e](https://github.com/bardesss/haelan/commit/92c954e11b5f89ec013eaf28c9bc6fa290c839c2))
* the health period read, five vitals against your usual ([#501](https://github.com/bardesss/haelan/issues/501)) ([d619761](https://github.com/bardesss/haelan/commit/d619761c091b50ba9092201b6316827d6ad72fd7))


### Bug Fixes

* **android:** replace the deprecated encrypted storage ([#553](https://github.com/bardesss/haelan/issues/553)) ([04e514d](https://github.com/bardesss/haelan/commit/04e514d54543a090df6dd5e891adea95df969306))
* **deps:** pull minimatch past the prototype key cache advisory ([#499](https://github.com/bardesss/haelan/issues/499)) ([2c7c998](https://github.com/bardesss/haelan/commit/2c7c99802fa9722aabbe88ebba5379c770f901c5))
* keep an excluded HRV or oxygen day empty ([#545](https://github.com/bardesss/haelan/issues/545)) ([e694705](https://github.com/bardesss/haelan/commit/e694705a6fb45bc669ed2523d012f6da5b8b815b)), refs [#533](https://github.com/bardesss/haelan/issues/533)
* keep stage times right on the night the clocks change ([#554](https://github.com/bardesss/haelan/issues/554)) ([ddb9818](https://github.com/bardesss/haelan/commit/ddb9818935bf3bbfae620be58ffe1ac2947db14f))
* leave out yesterday's readings on today's Night page ([#546](https://github.com/bardesss/haelan/issues/546)) ([1ba4111](https://github.com/bardesss/haelan/commit/1ba41111583f0d331593786928ef5df4bdca0ce4))
* list an ECG that has no result ([#543](https://github.com/bardesss/haelan/issues/543)) ([9e90a57](https://github.com/bardesss/haelan/commit/9e90a57095b57b8127581d0f082700b55b2b7ea6)), refs [#519](https://github.com/bardesss/haelan/issues/519)
* **web:** chart, Night page and Records bugs found in review ([#531](https://github.com/bardesss/haelan/issues/531)) ([2bed8c0](https://github.com/bardesss/haelan/commit/2bed8c0bbf8115d74d77d8c26d3abe042ea8ef5f))
* **web:** fit month names and figure labels on a phone ([#513](https://github.com/bardesss/haelan/issues/513)) ([0f22a6c](https://github.com/bardesss/haelan/commit/0f22a6c25bf937b55b56458451bd5d83f732ea48)), refs [#505](https://github.com/bardesss/haelan/issues/505)
* **web:** keep figure units inside their column at 320px ([#542](https://github.com/bardesss/haelan/issues/542)) ([9c8a42d](https://github.com/bardesss/haelan/commit/9c8a42d3a7adf7612f788595192bf415200b1f23))
* **web:** keep the day panel's verdict readable on a phone ([#551](https://github.com/bardesss/haelan/issues/551)) ([a959c71](https://github.com/bardesss/haelan/commit/a959c71fb161395e6912f7e6080dfae86e695945))
* **web:** set the page language to the one the app shows ([#532](https://github.com/bardesss/haelan/issues/532)) ([decf64f](https://github.com/bardesss/haelan/commit/decf64f55a4b6d934baca8a16bde22fa8a240fc9))

## [2.24.2](https://github.com/bardesss/haelan/compare/v2.24.1...v2.24.2) (2026-12-01)


### Bug Fixes

* **deps:** pull cross-spawn past the Windows batch-file injection advisory ([#488](https://github.com/bardesss/haelan/issues/488)) ([2623fbe](https://github.com/bardesss/haelan/commit/2623fbe1187133855e3c552d06229a1478a6ed23))

## [2.24.1](https://github.com/bardesss/haelan/compare/v2.24.0...v2.24.1) (2026-11-13)


### Bug Fixes

* **core:** a companion record moved at the source takes its old row with it ([#474](https://github.com/bardesss/haelan/issues/474)) ([be36c8f](https://github.com/bardesss/haelan/commit/be36c8f1393f4c79f83cc3549e344d8f3f30b242))
* **deps:** move hono and @hono/node-server past their advisories ([#472](https://github.com/bardesss/haelan/issues/472)) ([cc45aec](https://github.com/bardesss/haelan/commit/cc45aec0730bfb19e60af00654bd11e0bc90223d))

## [2.24.0](https://github.com/bardesss/haelan/compare/v2.23.0...v2.24.0) (2026-11-13)


### Features

* **android:** deletions and backdated entries reach the instance ([#470](https://github.com/bardesss/haelan/issues/470)) ([f69f1cd](https://github.com/bardesss/haelan/commit/f69f1cdad7ea90a7976edfd1416436b9991c4fef))
* **android:** the app that wrote a record is part of its source ([#467](https://github.com/bardesss/haelan/issues/467)) ([70ec812](https://github.com/bardesss/haelan/commit/70ec812b88d967eb0c6660c20c06df996e6b7230))


### Bug Fixes

* **android:** companion sync survives restores, bad clocks and flaky servers ([#464](https://github.com/bardesss/haelan/issues/464)) ([a7e0bfb](https://github.com/bardesss/haelan/commit/a7e0bfbe54c0c922016f378ca720e3aeccf0b7ed))
* **core:** sync survives a bad day, a rate limit and a crashed tick ([#468](https://github.com/bardesss/haelan/issues/468)) ([bb64240](https://github.com/bardesss/haelan/commit/bb6424052675216e121232258fe6f683301fd7a9))
* **core:** workout zones, rollup exclusions and split nights derive correctly ([#466](https://github.com/bardesss/haelan/issues/466)) ([d7a581e](https://github.com/bardesss/haelan/commit/d7a581eaf0d186e84847d24dbe1b8671dc09105d))
* review leftovers (setup messages, glance rollover, sync and companion follow-ups) ([#471](https://github.com/bardesss/haelan/issues/471)) ([3669066](https://github.com/bardesss/haelan/commit/3669066b81a46992dd3cea4994bbd0c8f18c2811))
* **server:** close the setup gate bypass and harden sign-in ([#461](https://github.com/bardesss/haelan/issues/461)) ([12b384a](https://github.com/bardesss/haelan/commit/12b384acb362ce4077a12b30edebf9906dda35b8))
* **server:** MCP summaries use full data and bad input answers 4xx ([#469](https://github.com/bardesss/haelan/issues/469)) ([9b62de8](https://github.com/bardesss/haelan/commit/9b62de85adc41dcda7a7d988b5491d5b0071d681))
* **web:** notes are never silently overwritten ([#463](https://github.com/bardesss/haelan/issues/463)) ([34202fe](https://github.com/bardesss/haelan/commit/34202feb33720de96823bd14e6f5a94cd249eabf))

## [2.23.0](https://github.com/bardesss/haelan/compare/v2.22.1...v2.23.0) (2026-10-29)


### Features

* body age, a mortality-equivalent age from the data you already have ([#452](https://github.com/bardesss/haelan/issues/452)) ([bb7a3df](https://github.com/bardesss/haelan/commit/bb7a3df92daf6d6dda6b4dc9c2fde941d491c123))
* heart rate zones for phone-only households ([#385](https://github.com/bardesss/haelan/issues/385)) ([#453](https://github.com/bardesss/haelan/issues/453)) ([d015340](https://github.com/bardesss/haelan/commit/d0153403c48f74eb45032662db0d9c199ec82dc8))

## [2.22.1](https://github.com/bardesss/haelan/compare/v2.22.0...v2.22.1) (2026-10-09)


### Bug Fixes

* **web:** a figure row says it compares the period's average, and its band says it is a day's ([#442](https://github.com/bardesss/haelan/issues/442)) ([8bd301c](https://github.com/bardesss/haelan/commit/8bd301c3b58a93dc55357263c6a4083308325685))

## [2.22.0](https://github.com/bardesss/haelan/compare/v2.21.0...v2.22.0) (2026-10-08)


### Features

* the dashboard names an HRV stretch ([#439](https://github.com/bardesss/haelan/issues/439)) ([615aed2](https://github.com/bardesss/haelan/commit/615aed2aca37e681824dbf9a51521196a5353617))
* the heart rate range reads by week on long ranges ([#440](https://github.com/bardesss/haelan/issues/440)) ([d719d88](https://github.com/bardesss/haelan/commit/d719d886d1ea450251b50b099a5a85e24b3d0f0d))
* the Recovery overview read, and the recovery index's daily usual ([#436](https://github.com/bardesss/haelan/issues/436)) ([5c66996](https://github.com/bardesss/haelan/commit/5c66996866266aff43b1aa94e341113601846bfb))
* the Recovery page on the overview pattern ([#438](https://github.com/bardesss/haelan/issues/438)) ([2da9f5c](https://github.com/bardesss/haelan/commit/2da9f5cc2c87cba1c709a2caa95739cce4c94b6b))


### Bug Fixes

* validate dates everywhere they are taken, and treat a residue spread as flat ([#441](https://github.com/bardesss/haelan/issues/441)) ([c2656aa](https://github.com/bardesss/haelan/commit/c2656aabf4edf099e8b1f07cd3a552d7885bd582))

## [2.21.0](https://github.com/bardesss/haelan/compare/v2.20.0...v2.21.0) (2026-10-08)


### Features

* the recovery index reads HRV on ln and is fitted to Google's score ([#433](https://github.com/bardesss/haelan/issues/433)) ([739f86d](https://github.com/bardesss/haelan/commit/739f86da5b3616609e0a008406e068764c8b075a))

## [2.20.0](https://github.com/bardesss/haelan/compare/v2.19.0...v2.20.0) (2026-10-08)


### Features

* HRV deviation, a stretch away from your usual ([#431](https://github.com/bardesss/haelan/issues/431)) ([3482abe](https://github.com/bardesss/haelan/commit/3482abe66c246c2b6579fbcea522309c2776a65f))

## [2.19.0](https://github.com/bardesss/haelan/compare/v2.18.0...v2.19.0) (2026-10-01)


### Features

* fill a phone-only workout from its readings, and a Health API sync button ([#426](https://github.com/bardesss/haelan/issues/426)) ([00ad894](https://github.com/bardesss/haelan/commit/00ad8941b4fe4a0e1a0bf15725797e7eb9778fbb))

## [2.18.0](https://github.com/bardesss/haelan/compare/v2.17.0...v2.18.0) (2026-09-30)


### Features

* explain, one chain that stops at the first account of an empty reading ([#418](https://github.com/bardesss/haelan/issues/418)) ([07f8f47](https://github.com/bardesss/haelan/commit/07f8f47b67a884490b6b113398e983ef70b90213))
* explain's comparison kind, a suppressed comparison is not enough data ([#423](https://github.com/bardesss/haelan/issues/423)) ([8f179f2](https://github.com/bardesss/haelan/commit/8f179f22c4dd8232c79ad267c5a6ee91a2a749d1)), closes [#412](https://github.com/bardesss/haelan/issues/412)
* explain's day kind, what sits away from usual and what was lived beside it ([#422](https://github.com/bardesss/haelan/issues/422)) ([baa249e](https://github.com/bardesss/haelan/commit/baa249e579311ad84b5c8e9a97cca77524cdf42f))
* explain's recovery kind, what the recovery index on one day stands on ([#420](https://github.com/bardesss/haelan/issues/420)) ([9afb099](https://github.com/bardesss/haelan/commit/9afb099c92434ff05c4c77d6bada2c508880b63c))
* explain's workout kind, what stands out about one session ([#421](https://github.com/bardesss/haelan/issues/421)) ([0069111](https://github.com/bardesss/haelan/commit/0069111d1f8f3c59eff2fce3729831d62500a434))
* records and workout figures per sport ([#424](https://github.com/bardesss/haelan/issues/424)) ([f8ce39c](https://github.com/bardesss/haelan/commit/f8ce39c2db206d076b6c9e2d6569b737b5e1e2d6))

## [2.17.0](https://github.com/bardesss/haelan/compare/v2.16.0...v2.17.0) (2026-09-30)


### Features

* heart-rate recovery, the morning before, pace and cadence on the workout page ([#415](https://github.com/bardesss/haelan/issues/415)) ([74189bc](https://github.com/bardesss/haelan/commit/74189bc455a3815cc9bdcf579fb8f490359b0154))
* same-route times, fastest efforts and GPS records ([#417](https://github.com/bardesss/haelan/issues/417)) ([264d5a0](https://github.com/bardesss/haelan/commit/264d5a00febc0743ca83b570bff3d44c93e1fedf))
* sleep and activity period reads ([#410](https://github.com/bardesss/haelan/issues/410)) ([fbdc9c7](https://github.com/bardesss/haelan/commit/fbdc9c7a0150f705d649af9b61a80b6a5fb96b80))
* stage timing, sleeping heart-rate dip and a morning summary on the night page ([#413](https://github.com/bardesss/haelan/issues/413)) ([1a88a53](https://github.com/bardesss/haelan/commit/1a88a5379130460f996295c519fcc1887ec23065))
* the Activity page, redesigned around the period's usual ([#416](https://github.com/bardesss/haelan/issues/416)) ([890ea07](https://github.com/bardesss/haelan/commit/890ea07e2462605cbd583133cb2226e4842921b7))
* the Sleep page, redesigned around the period's usual ([#414](https://github.com/bardesss/haelan/issues/414)) ([acbd7b3](https://github.com/bardesss/haelan/commit/acbd7b398d1efdb2adaa7149bd632b354b704287))

## [2.16.0](https://github.com/bardesss/haelan/compare/v2.15.1...v2.16.0) (2026-09-29)


### Features

* server reads for the night and workout pages, every figure judged against its usual range ([#400](https://github.com/bardesss/haelan/issues/400)) ([340db40](https://github.com/bardesss/haelan/commit/340db40eed4cea9b8cec1294871e6305c63ae7f8))
* the night page, every figure against its usual range ([#401](https://github.com/bardesss/haelan/issues/401)) ([ca4a245](https://github.com/bardesss/haelan/commit/ca4a245126fd34160b5d0aacab6fe6bdc6f2fb1d))
* the workout page, every figure against its usual range ([#402](https://github.com/bardesss/haelan/issues/402)) ([a8afe47](https://github.com/bardesss/haelan/commit/a8afe47a8a955e3763cc5ceb46a6646edf9d3fc8))


### Bug Fixes

* durations read "6u 36m" in Dutch ([#408](https://github.com/bardesss/haelan/issues/408)) ([bb005f2](https://github.com/bardesss/haelan/commit/bb005f224f3be891191007cf82e03f5a94e178d1))
* records read merged workouts, so each event counts once ([#406](https://github.com/bardesss/haelan/issues/406)) ([4f5d2e3](https://github.com/bardesss/haelan/commit/4f5d2e34ba8f6039a081ae327cdec098ed4ac268))
* workout milestones count merged workouts ([#407](https://github.com/bardesss/haelan/issues/407)) ([e80472d](https://github.com/bardesss/haelan/commit/e80472dda37c51f8ee89c0331b8526dfacbb2816))

## [2.15.1](https://github.com/bardesss/haelan/compare/v2.15.0...v2.15.1) (2026-09-28)


### Bug Fixes

* adding a chip works, and five positive default chips ([#397](https://github.com/bardesss/haelan/issues/397)) ([4f84035](https://github.com/bardesss/haelan/commit/4f84035d4e82c58be3cda82fbca27e9c2aac912d))

## [2.15.0](https://github.com/bardesss/haelan/compare/v2.14.0...v2.15.0) (2026-09-28)


### Features

* today follows the phone's time zone ([#394](https://github.com/bardesss/haelan/issues/394)) ([58170a1](https://github.com/bardesss/haelan/commit/58170a18bd4a8791d2c1f45c7533ffc931a38b5f))

## [2.14.0](https://github.com/bardesss/haelan/compare/v2.13.0...v2.14.0) (2026-09-28)


### Features

* **android:** the glance on the phone (M9d) ([09ed379](https://github.com/bardesss/haelan/commit/09ed379b28beb9e7970e21ea89d1721f0c029250))
* **web:** inside the Android app the page shows only its content ([09ed379](https://github.com/bardesss/haelan/commit/09ed379b28beb9e7970e21ea89d1721f0c029250))


### Bug Fixes

* **server:** an unparseable content type answers 415, not 500 ([09ed379](https://github.com/bardesss/haelan/commit/09ed379b28beb9e7970e21ea89d1721f0c029250))

## [2.13.0](https://github.com/bardesss/haelan/compare/v2.12.0...v2.13.0) (2026-09-27)


### Features

* quick logging - how the day felt, what happened, and its note (M9c) ([#386](https://github.com/bardesss/haelan/issues/386)) ([5c3a9d1](https://github.com/bardesss/haelan/commit/5c3a9d1c1a085c30b7cef0f4412fea8efc7a3c55))


### Bug Fixes

* **web:** a reopened log panel shows the note just saved ([#388](https://github.com/bardesss/haelan/issues/388)) ([3878950](https://github.com/bardesss/haelan/commit/38789506da237090d5f0f1502e802c048892ca4a))

## [2.12.0](https://github.com/bardesss/haelan/compare/v2.11.1...v2.12.0) (2026-09-25)


### Features

* readable default names for known app sources ([#383](https://github.com/bardesss/haelan/issues/383)) ([feaa4d0](https://github.com/bardesss/haelan/commit/feaa4d09d6792440b7bda699abf6a64292354a27))


### Bug Fixes

* **web:** a calendar legend of two short lines, the dot it means drawn rather than named ([#381](https://github.com/bardesss/haelan/issues/381)) ([ff0dd63](https://github.com/bardesss/haelan/commit/ff0dd6355505f7efebaf9bd120b9c73c55af3c71))
* **web:** keep long device names inside the status panel, and say what the sync failed on ([#384](https://github.com/bardesss/haelan/issues/384)) ([9b040a9](https://github.com/bardesss/haelan/commit/9b040a9c7f342dca266d29dbd7618cfb993d360d))

## [2.11.1](https://github.com/bardesss/haelan/compare/v2.11.0...v2.11.1) (2026-09-25)


### Bug Fixes

* strip dots judged against their own day, and the day navigation's loose ends ([#379](https://github.com/bardesss/haelan/issues/379)) ([14b5175](https://github.com/bardesss/haelan/commit/14b5175939ab4f54165350b217790be16b1bd471))

## [2.11.0](https://github.com/bardesss/haelan/compare/v2.10.1...v2.11.0) (2026-09-25)


### Features

* step through the dashboard day by day ([#377](https://github.com/bardesss/haelan/issues/377)) ([8c808fa](https://github.com/bardesss/haelan/commit/8c808fa0ac815501bfcfae19135b5e30d943c9d2))

## [2.10.1](https://github.com/bardesss/haelan/compare/v2.10.0...v2.10.1) (2026-09-25)


### Bug Fixes

* **web:** the usual band's labels sit at the strip's start, and the band always fits ([#375](https://github.com/bardesss/haelan/issues/375)) ([aae3255](https://github.com/bardesss/haelan/commit/aae32555c55c5c3bfaf2a73c1436fb1e85483e9f))

## [2.10.0](https://github.com/bardesss/haelan/compare/v2.9.0...v2.10.0) (2026-09-25)


### Features

* a status panel beside your name, replacing the rail's sync line ([#368](https://github.com/bardesss/haelan/issues/368)) ([42d6b73](https://github.com/bardesss/haelan/commit/42d6b732ee3d9b1e2e9c10874f9daf5a0bc23b38))
* warnings about a quiet source live in the status panel alone ([#373](https://github.com/bardesss/haelan/issues/373)) ([8dc8c85](https://github.com/bardesss/haelan/commit/8dc8c85fb9c8010e4e2c44589e042641c2f48922))
* **web:** the dashboard as a home screen ([#374](https://github.com/bardesss/haelan/issues/374)) ([54b183e](https://github.com/bardesss/haelan/commit/54b183e19bec65448ae7da261a88de6b2d70a032))


### Bug Fixes

* four suspected bugs, all real, plus a stale dashboard glance ([#371](https://github.com/bardesss/haelan/issues/371)) ([611ab15](https://github.com/bardesss/haelan/commit/611ab1506158a4aeca1a93c513a181e766a9342c))
* the status panel's leftover minor issues ([#370](https://github.com/bardesss/haelan/issues/370)) ([3ac9662](https://github.com/bardesss/haelan/commit/3ac9662e1cb790567263b793cae4d3d708859ce3))

## [2.9.0](https://github.com/bardesss/haelan/compare/v2.8.2...v2.9.0) (2026-09-24)


### Features

* **web:** draw the route basemap in our own tokens, from OpenFreeMap vector tiles ([#366](https://github.com/bardesss/haelan/issues/366)) ([94960ab](https://github.com/bardesss/haelan/commit/94960ab239ac6acae944119edf7badb72a83b0da))

## [2.8.2](https://github.com/bardesss/haelan/compare/v2.8.1...v2.8.2) (2026-09-24)


### Bug Fixes

* **web:** bundle MapLibre's worker, so the route line draws ([#364](https://github.com/bardesss/haelan/issues/364)) ([d3d5438](https://github.com/bardesss/haelan/commit/d3d543859648fa3b33ab52c770ed91bc1ce88304))

## [2.8.1](https://github.com/bardesss/haelan/compare/v2.8.0...v2.8.1) (2026-09-24)


### Bug Fixes

* **web:** the route draws on a themed map, and today's workouts sit in the today column ([#362](https://github.com/bardesss/haelan/issues/362)) ([42974ee](https://github.com/bardesss/haelan/commit/42974ee84514b6f0bdf09f1b780b2fba4a6d4560))

## [2.8.0](https://github.com/bardesss/haelan/compare/v2.7.0...v2.8.0) (2026-09-24)


### Features

* one workout per event, and today's activities on the dashboard ([#359](https://github.com/bardesss/haelan/issues/359)) ([e5316f6](https://github.com/bardesss/haelan/commit/e5316f6bb33d3de7541bf7e53c77d436a494346f))


### Bug Fixes

* **android:** stop requesting the route permission, and release withheld routes one workout at a time ([#357](https://github.com/bardesss/haelan/issues/357)) ([0c299c1](https://github.com/bardesss/haelan/commit/0c299c1bc1330bb1ea4eb669a9b4eed1a4cafb22))
* **core:** a stale source whose data carries on elsewhere stops warning ([#358](https://github.com/bardesss/haelan/issues/358)) ([99b7718](https://github.com/bardesss/haelan/commit/99b7718ded5dc6e7477be1004bf6b7d68f8c2120))
* **web:** a finished sync refreshes the page it ran for ([#356](https://github.com/bardesss/haelan/issues/356)) ([1ee14ba](https://github.com/bardesss/haelan/commit/1ee14bac97f48cd647d83640c4e4265bc978b85c))

## [2.7.0](https://github.com/bardesss/haelan/compare/v2.6.0...v2.7.0) (2026-09-24)


### Features

* **web:** the dashboard becomes the glance (M9b) ([#354](https://github.com/bardesss/haelan/issues/354)) ([9d7a44a](https://github.com/bardesss/haelan/commit/9d7a44a44e088938be11193ecd1015c589308937))

## [2.6.0](https://github.com/bardesss/haelan/compare/v2.5.0...v2.6.0) (2026-09-23)


### Features

* the glance payload (M9a) ([#350](https://github.com/bardesss/haelan/issues/350)) ([0fe0a4c](https://github.com/bardesss/haelan/commit/0fe0a4c8b351d44f45b67aded45a88bac2aaf930))


### Bug Fixes

* **mcp:** a refused client sees JSON and a reason, not the web shell ([#353](https://github.com/bardesss/haelan/issues/353)) ([4c4de63](https://github.com/bardesss/haelan/commit/4c4de63acc50317231a8051e31658726eb53d532))

## [2.5.0](https://github.com/bardesss/haelan/compare/v2.4.0...v2.5.0) (2026-09-23)


### Features

* **web:** a card says so when a source feeding it has gone quiet ([#348](https://github.com/bardesss/haelan/issues/348)) ([42d5f0c](https://github.com/bardesss/haelan/commit/42d5f0c9a7f3e22a80dc937fd5e764125bc4e68d))
* **web:** cards that say their method once, comparisons you can read at a glance, charts on clock time ([#345](https://github.com/bardesss/haelan/issues/345)) ([65e6e5a](https://github.com/bardesss/haelan/commit/65e6e5a204c84644197e3e55df92e6944d0fa51d))
* **web:** step, switch and jump without the mouse ([#347](https://github.com/bardesss/haelan/issues/347)) ([a05c79f](https://github.com/bardesss/haelan/commit/a05c79f681c5e96a4ce7a1e919d1bf5283d3be23))
* **web:** the same days a year earlier, beside this year's ([#349](https://github.com/bardesss/haelan/issues/349)) ([eb035bd](https://github.com/bardesss/haelan/commit/eb035bde4f0ad2731c1fc16ccfba204d09aaa3d9))

## [2.4.0](https://github.com/bardesss/haelan/compare/v2.3.0...v2.4.0) (2026-09-23)


### Features

* **web:** a per-night figure beside the balance headline ([#342](https://github.com/bardesss/haelan/issues/342)) ([0d6fb73](https://github.com/bardesss/haelan/commit/0d6fb7381c55b00f1abfe774145baa04714c1d0a))
* **web:** Sleep balance card  ([#333](https://github.com/bardesss/haelan/issues/333)) ([dfd662e](https://github.com/bardesss/haelan/commit/dfd662e2c2a44624bdf79a0a8b48e38061e007b0))


### Bug Fixes

* **web:** a harvested recovery score is not something you wrote ([#340](https://github.com/bardesss/haelan/issues/340)) ([7ce07cc](https://github.com/bardesss/haelan/commit/7ce07ccd909cdba90daf73efd51c022c8ba40c00))

## [2.3.0](https://github.com/bardesss/haelan/compare/v2.2.0...v2.3.0) (2026-09-22)


### Features

* **web:** a recovery tile that fills its card, and one card for the zone minutes ([#338](https://github.com/bardesss/haelan/issues/338)) ([b5e7eb2](https://github.com/bardesss/haelan/commit/b5e7eb2ff5292e5c18892ec59b19fe03244bdda3))

## [2.2.0](https://github.com/bardesss/haelan/compare/v2.1.0...v2.2.0) (2026-09-22)


### Features

* say when a route exists and Health Connect would not release it ([#332](https://github.com/bardesss/haelan/issues/332)) ([170af16](https://github.com/bardesss/haelan/commit/170af16011a983e7697a6a773f5afc2280697619))
* **web:** rows that fill the width, and a rail foot with one way to your own page ([#334](https://github.com/bardesss/haelan/issues/334)) ([f4e840e](https://github.com/bardesss/haelan/commit/f4e840eb3b9f053733d64343a3e0df0faee20bd5))

## [2.1.0](https://github.com/bardesss/haelan/compare/v2.0.4...v2.1.0) (2026-09-21)


### Features

* draw a workout's GPS route, read from Health Connect ([#328](https://github.com/bardesss/haelan/issues/328)) ([8c37bba](https://github.com/bardesss/haelan/commit/8c37bba74fdd55699375729230bcf0070518a09f))


### Bug Fixes

* **web:** the about icon has a size, and the rail foot fits two sentences ([#326](https://github.com/bardesss/haelan/issues/326)) ([39ecea6](https://github.com/bardesss/haelan/commit/39ecea61f992872d37e7e09ac8b302fd904ef96d))

## [2.0.4](https://github.com/bardesss/haelan/compare/v2.0.3...v2.0.4) (2026-09-20)


### Bug Fixes

* **ci:** create the app tag release-please skips, so an app release ships ([#317](https://github.com/bardesss/haelan/issues/317)) ([073140a](https://github.com/bardesss/haelan/commit/073140a9fe4495b38988413356a3b22f4f875a4f))

## [2.0.3](https://github.com/bardesss/haelan/compare/v2.0.2...v2.0.3) (2026-09-20)


### Features

* a console tool for the password reset this app has never had ([#131](https://github.com/bardesss/haelan/issues/131)) ([21cdf17](https://github.com/bardesss/haelan/commit/21cdf17e26abdd9bb16d8119751c8e426e6e0005))
* a recovery index, haelan's own version of a score no API will hand over ([#296](https://github.com/bardesss/haelan/issues/296)) ([a9e0ab3](https://github.com/bardesss/haelan/commit/a9e0ab35a9814cc6d584b3c73f6ce6331ab2da91))
* a source that has stopped reporting says so ([#246](https://github.com/bardesss/haelan/issues/246)) ([517c2da](https://github.com/bardesss/haelan/commit/517c2dad7345a80391d3fbe5a472c4ce73a5aaa6))
* a source that stopped inside the range says so on the page ([#250](https://github.com/bardesss/haelan/issues/250)) ([52c754b](https://github.com/bardesss/haelan/commit/52c754b7676555b706f0f9f12834298c2564745b))
* an account's name, username, timezone and password can be changed after it is created ([#136](https://github.com/bardesss/haelan/issues/136)) ([b6153bf](https://github.com/bardesss/haelan/commit/b6153bf6b0325f9abab48bf9ffdb686ff76740f9))
* **core,server,web:** a person whose rebuild failed is finally told so ([#285](https://github.com/bardesss/haelan/issues/285)) ([e91fe35](https://github.com/bardesss/haelan/commit/e91fe352db91ccf4b843fef75531deb49737403c))
* **core:** a browser safe metrics subpath, so pages stop copying the catalogue ([#69](https://github.com/bardesss/haelan/issues/69)) ([24cf29d](https://github.com/bardesss/haelan/commit/24cf29de264b0734ab92843dad7c9cd51693fd19))
* **core:** M1a store, schema, credentials and raw archive ([#12](https://github.com/bardesss/haelan/issues/12)) ([5995f8e](https://github.com/bardesss/haelan/commit/5995f8e7f862c36c6d3c4cdc002b462513917500))
* **core:** M1b API client, catalogue and field mapping ([#14](https://github.com/bardesss/haelan/issues/14)) ([d9f1088](https://github.com/bardesss/haelan/commit/d9f10882d2513db8b4be5cbed04a640d18f611fb))
* **core:** M1c sync engine, day aligned windows and per row sources ([#19](https://github.com/bardesss/haelan/issues/19)) ([885551a](https://github.com/bardesss/haelan/commit/885551a47f34c416572d2d0f03222bcaf5098f56))
* **core:** M2a metric catalogue, daily rollups and the derive queue ([#38](https://github.com/bardesss/haelan/issues/38)) ([21e4801](https://github.com/bardesss/haelan/commit/21e480155b5a25e1e9c743568a815cca269f83bd))
* **core:** M2b source priority, merged daily rows and overrides at derivation ([#45](https://github.com/bardesss/haelan/issues/45)) ([9c5c4fb](https://github.com/bardesss/haelan/commit/9c5c4fbed6aac840b2ee60e6b8b5f2ada1d38e7e))
* **core:** M2c sleep derivation, night assembly and nap detection ([#50](https://github.com/bardesss/haelan/issues/50)) ([182a726](https://github.com/bardesss/haelan/commit/182a726b7e66310084db6b2a6e40e2ff1dd544dd))
* **core:** M2d baselines, insight suppression and the person bound query layer ([#51](https://github.com/bardesss/haelan/issues/51)) ([9be53d1](https://github.com/bardesss/haelan/commit/9be53d1ece4b64784e5eaf6c298ab473925fae88))
* **core:** M2e rebuild from tier 1 with re-resolved source identity ([#55](https://github.com/bardesss/haelan/issues/55)) ([d746833](https://github.com/bardesss/haelan/commit/d7468339f1d4f87505b6a50d81f28f316b948c18))
* **core:** one unreplayable page costs that page, not the whole archive ([#288](https://github.com/bardesss/haelan/issues/288)) ([7dfd3ad](https://github.com/bardesss/haelan/commit/7dfd3adc43bf6598a6031eaf94f120807abd4f61))
* **core:** the detail page spine, and the archive re-mapped onto it ([#141](https://github.com/bardesss/haelan/issues/141)) ([3eb7ff7](https://github.com/bardesss/haelan/commit/3eb7ff7dcd016a79163bf12e9f63dc0ec45f1e42))
* **core:** the query layer M4a's agent surfaces read through ([#138](https://github.com/bardesss/haelan/issues/138)) ([73de283](https://github.com/bardesss/haelan/commit/73de28374a0af671d341cccb0a5369520c590e86))
* **demo:** a browsable demo, recorded from the real app and served as static files ([#215](https://github.com/bardesss/haelan/issues/215)) ([7c62858](https://github.com/bardesss/haelan/commit/7c62858773bfe021cb49e5b0815130495c910c7b))
* haelan installs into a Proxmox LXC without Docker ([#229](https://github.com/bardesss/haelan/issues/229)) ([d957716](https://github.com/bardesss/haelan/commit/d957716893fc51e04aea734de354eb7566f02567))
* Haelan's own cardio load, and the per-split heart rate the watch never wrote ([#191](https://github.com/bardesss/haelan/issues/191)) ([dd4a15a](https://github.com/bardesss/haelan/commit/dd4a15afc2d8837d2a46f5a94bf8294572354192))
* how many backups to keep, and how often, become settings rather than variables ([#205](https://github.com/bardesss/haelan/issues/205)) ([b2cd24b](https://github.com/bardesss/haelan/commit/b2cd24bb17f4db3537c2227975944f4ced980946)), closes [#150](https://github.com/bardesss/haelan/issues/150)
* M1d wizard, accounts and the setup flow ([#21](https://github.com/bardesss/haelan/issues/21)) ([9254125](https://github.com/bardesss/haelan/commit/92541255a45a1fa510742e3365f78ce4699ee57b))
* **probe:** M0 auth probe, answers scope, field paths and volume ([#11](https://github.com/bardesss/haelan/issues/11)) ([3f17ebc](https://github.com/bardesss/haelan/commit/3f17ebcd9ee35e8c447d6beffaa02e7ed6b35045))
* say which of your sources wins a contested day ([#279](https://github.com/bardesss/haelan/issues/279)) ([7ec89bb](https://github.com/bardesss/haelan/commit/7ec89bb6375ae4794f12f35575782d35bde4c601))
* **server:** M3b-2 HTTP surface, ten person bound reads behind one guard ([#67](https://github.com/bardesss/haelan/issues/67)) ([15c8a8b](https://github.com/bardesss/haelan/commit/15c8a8bf40d92b572d34eee4d0f8473e868e99ce))
* **server:** thirteen tools and an MCP server on stdio ([#144](https://github.com/bardesss/haelan/issues/144)) ([0faee79](https://github.com/bardesss/haelan/commit/0faee798f8caa33c9fe36524843fb8e199b97b2e))
* **site:** a landing page, published to GitHub Pages on every release ([#212](https://github.com/bardesss/haelan/issues/212)) ([b716193](https://github.com/bardesss/haelan/commit/b7161938a9ea4e2933806d41ef055a98ab7a9762))
* sql_query, over a projection nothing else is in ([#164](https://github.com/bardesss/haelan/issues/164)) ([79e8b2d](https://github.com/bardesss/haelan/commit/79e8b2d2a3e89c80fa5c589a8b60080c855d4720))
* tell an admin when a newer release is out, if they ask for it ([#269](https://github.com/bardesss/haelan/issues/269)) ([d30ddff](https://github.com/bardesss/haelan/commit/d30ddff0398bbfb87174a2b9ed1d95e2b33d13ef))
* the agent surface over HTTP, behind a token that belongs to one person ([#159](https://github.com/bardesss/haelan/issues/159)) ([df7a3e2](https://github.com/bardesss/haelan/commit/df7a3e241e8b93df507484947a840b7881669558))
* the all-time page, and what only the archive can answer ([#253](https://github.com/bardesss/haelan/issues/253)) ([6da32e3](https://github.com/bardesss/haelan/commit/6da32e383a8efaa16f15ef23d7f0c14d69a30212))
* the landing page's screenshots open full size, and cannot drift from the README ([#239](https://github.com/bardesss/haelan/issues/239)) ([4e5e65b](https://github.com/bardesss/haelan/commit/4e5e65b9ccd7b6d89dfde36102cadd4300dd600b))
* the maintenance card can download the latest backup ([#243](https://github.com/bardesss/haelan/issues/243)) ([bc990ad](https://github.com/bardesss/haelan/commit/bc990adcb285ae28c75fc70a05ee4da673452454))
* the members card says who the admin is, and how each member is doing ([#271](https://github.com/bardesss/haelan/issues/271)) ([f59d2fa](https://github.com/bardesss/haelan/commit/f59d2fa4ca1b237c2ebb5df59b05dfb631a9ca2e))
* the records a session holds, and the device that set a record ([#256](https://github.com/bardesss/haelan/issues/256)) ([a4d6515](https://github.com/bardesss/haelan/commit/a4d6515b0f725d29b6172df7ba9baf7e027cb11d))
* **tokens:** chart tokens with enforced colour blindness and contrast checks ([1f6f468](https://github.com/bardesss/haelan/commit/1f6f4688908c666a0c1a6e156d1ed6e6c010b1d3))
* **tokens:** colour conversion, cvd simulation and contrast ([7bcc2bb](https://github.com/bardesss/haelan/commit/7bcc2bb8b665b3eefd352e3b4bc676f3c9b599f9))
* **tokens:** emit css custom properties for both themes ([36c031c](https://github.com/bardesss/haelan/commit/36c031c41a218be1abdc90190df846715a13dac9))
* **tokens:** primitive and semantic layers for both themes ([800cfc5](https://github.com/bardesss/haelan/commit/800cfc58a5147f35e51e7e0db1bef1dc0be9c5b4))
* **tokens:** raise the type scale floor to 12px ([b0426ac](https://github.com/bardesss/haelan/commit/b0426ac734771b3fac5711b92ef682c955ea4fd1))
* **web:** a card with nothing to show renders nothing at all ([#293](https://github.com/bardesss/haelan/issues/293)) ([cea5f18](https://github.com/bardesss/haelan/commit/cea5f185a7fa7564f9098e4b00fbabc34aead370))
* **web:** a day tile says how that day sat against your own usual ([#262](https://github.com/bardesss/haelan/issues/262)) ([3072a58](https://github.com/bardesss/haelan/commit/3072a586d950f8c748478b10011bf31e79a6e22a))
* **web:** a readable sessions list, a fitted sleep axis, and a rail that follows the pages you keep ([#265](https://github.com/bardesss/haelan/issues/265)) ([97b4d53](https://github.com/bardesss/haelan/commit/97b4d53132e3f8305448df474f3d2f0b54262ef5))
* **web:** a weekly cardio load target and an acute to chronic workload ratio ([#203](https://github.com/bardesss/haelan/issues/203)) ([4f9b5a9](https://github.com/bardesss/haelan/commit/4f9b5a9095c575e977cdb901e2d3b7ac3e3dcf58))
* **web:** app shell built from semantic tokens only ([268aa9c](https://github.com/bardesss/haelan/commit/268aa9caa36a37b79e3e2160c41bf19460cf6706))
* **web:** dashboard and sleep reference pages with styling spec ([3e2dd33](https://github.com/bardesss/haelan/commit/3e2dd337201aca16d2b9afc190b6c8850d2aa4ed))
* **web:** deterministic fixtures, sparkline and heart rate range chart ([77d9a8f](https://github.com/bardesss/haelan/commit/77d9a8f34cd75e803f0cb9314ec3acac1034488f))
* **web:** distance and floors draw a labelled bar chart, side by side ([#181](https://github.com/bardesss/haelan/issues/181)) ([bf5620c](https://github.com/bardesss/haelan/commit/bf5620c3675c26bccb8d192716bf15b8d52e19f9))
* **web:** every chart says which day and what value, on hover ([#154](https://github.com/bardesss/haelan/issues/154)) ([82e758d](https://github.com/bardesss/haelan/commit/82e758d48d911d268ae32da9909bbbc1d39a4a35))
* **web:** four bands of active minutes that actually partition the day ([#210](https://github.com/bardesss/haelan/issues/210)) ([5f3a891](https://github.com/bardesss/haelan/commit/5f3a89141662344b76a19711b22ed5a1b943797d))
* **web:** hypnogram, sleep schedule and activity heatmap ([d1dd9a4](https://github.com/bardesss/haelan/commit/d1dd9a4deb60c01d444fd6dcfbda1f515e005796))
* **web:** M3a web foundations, so the reader can get in and the pages have something to stand on ([#64](https://github.com/bardesss/haelan/issues/64)) ([bef38a4](https://github.com/bardesss/haelan/commit/bef38a437513a008cad68899d9e7d65e972924e5))
* **web:** M3d-1 page spine, and the Dashboard reading real data ([#68](https://github.com/bardesss/haelan/issues/68)) ([ff00bed](https://github.com/bardesss/haelan/commit/ff00bed6eb06c6c1d81bf94a5191c1f605f7bca6))
* **web:** M3d-2 Activity, Sleep and Recovery, on one card that cannot lie ([#71](https://github.com/bardesss/haelan/issues/71)) ([bb0eca4](https://github.com/bardesss/haelan/commit/bb0eca4b3409a4c79bfffffcd77ff1569a651a1c))
* **web:** M7, the small screen ([#241](https://github.com/bardesss/haelan/issues/241)) ([e411caa](https://github.com/bardesss/haelan/commit/e411caaa1d26055536182fa48dd660b0f57a179e))
* **web:** one control row line on a phone, and sync moved to the shell ([#287](https://github.com/bardesss/haelan/issues/287)) ([c95c811](https://github.com/bardesss/haelan/commit/c95c81167dcd78b3be20b149d71cacf4c3fa19b8))
* **web:** real nav icons, no underline, larger type scale ([ee5eb05](https://github.com/bardesss/haelan/commit/ee5eb05fb3b7e5a1cf95858f7ca72ea406a7242c))
* **web:** rebrand to haelan and finish the app shell ([#10](https://github.com/bardesss/haelan/issues/10)) ([892e291](https://github.com/bardesss/haelan/commit/892e29171da50b9e5157749f2873a05febdc052b))
* **web:** resolve chart colours from tokens at render time ([f975be7](https://github.com/bardesss/haelan/commit/f975be714b5a27a7be3487c88ffba296dd61fbcf))
* **web:** settings puts its narrow sections side by side ([#148](https://github.com/bardesss/haelan/issues/148)) ([8c82dd0](https://github.com/bardesss/haelan/commit/8c82dd07b5b212c2ddf0dbc3d9ded49e36633c67))
* **web:** settings split into your account and this instance ([#267](https://github.com/bardesss/haelan/issues/267)) ([e9efd2c](https://github.com/bardesss/haelan/commit/e9efd2ca1251c368b031d3e40d59a9682ad5a8a0))
* **web:** the mark is drawn from the tokens, and worn everywhere ([#162](https://github.com/bardesss/haelan/issues/162)) ([32d27ec](https://github.com/bardesss/haelan/commit/32d27ece7036fb4cb6f5171de761c9e387039308))
* **web:** the night page, and M8 closes with it ([#174](https://github.com/bardesss/haelan/issues/174)) ([f2bd818](https://github.com/bardesss/haelan/commit/f2bd818d0938e0955fb1ff7d0351ee082c2db3e0))
* **web:** the project links and the version move into a Settings card ([#260](https://github.com/bardesss/haelan/issues/260)) ([e014c2a](https://github.com/bardesss/haelan/commit/e014c2ad5e8451194cc29da69b7ff87c1589cdf1))
* **web:** the rebuild notice says how old it is ([#295](https://github.com/bardesss/haelan/issues/295)) ([e664c26](https://github.com/bardesss/haelan/commit/e664c262cff4d73c4ca71654a83cf85431b33143))
* **web:** the workout page, and the exclude control no browser could reach ([#172](https://github.com/bardesss/haelan/issues/172)) ([8fd36d5](https://github.com/bardesss/haelan/commit/8fd36d5b7f6c2392ac82b2293b3e82f49b4b9f93))
* **web:** tiles that are tiles, lists that stop at a measure, and figures that say what they are ([#258](https://github.com/bardesss/haelan/issues/258)) ([00a8855](https://github.com/bardesss/haelan/commit/00a88553749dbe84c0ef141a599e92ba14eabdda))


### Bug Fixes

* **android:** system bar insets, a header, and Obtainium's own badge ([#307](https://github.com/bardesss/haelan/issues/307)) ([5145353](https://github.com/bardesss/haelan/commit/5145353d6b59dfeb5929b941a8ae39bd5abb1a26))
* better-sqlite3 13, and the Node floor that actually made it fail ([#234](https://github.com/bardesss/haelan/issues/234)) ([5d39052](https://github.com/bardesss/haelan/commit/5d39052867a7435de7b9809b808161f3e984165c))
* **ci:** cut the release with the workflow's own token, not the PAT ([#184](https://github.com/bardesss/haelan/issues/184)) ([dd66111](https://github.com/bardesss/haelan/commit/dd6611155283ad12aac217b39937e39a450332e0))
* **ci:** put a version back in the release pull request title ([#312](https://github.com/bardesss/haelan/issues/312)) ([81df111](https://github.com/bardesss/haelan/commit/81df1112ee697625f08490e53021437a6a2328e3))
* **ci:** the release is a draft until its image is on the registry ([#183](https://github.com/bardesss/haelan/issues/183)) ([1b6e3ec](https://github.com/bardesss/haelan/commit/1b6e3ec154402f46d3f57418caa921dca8bfc149))
* close the M2 audit findings before M3 begins ([#62](https://github.com/bardesss/haelan/issues/62)) ([2ad42d4](https://github.com/bardesss/haelan/commit/2ad42d44d09ea61899c14711bf8034cc42aa3e94))
* **core,web:** say when a rebuild produced nothing, and stop the hook-timeout flake ([#291](https://github.com/bardesss/haelan/issues/291)) ([d1c8c38](https://github.com/bardesss/haelan/commit/d1c8c383ed290c16525c03925c8b9c9164392741))
* **core:** a body that repeats a session no longer costs a person their rebuild ([#277](https://github.com/bardesss/haelan/issues/277)) ([cacc225](https://github.com/bardesss/haelan/commit/cacc22525405aa70c19e56a0240b465915e8c976))
* **core:** insert a day's derived rows in chunks, not one statement each ([#283](https://github.com/bardesss/haelan/issues/283)) ([37fb04e](https://github.com/bardesss/haelan/commit/37fb04e9cefba3392fc139b4b2308def9b2c05fc)), closes [#275](https://github.com/bardesss/haelan/issues/275)
* **core:** prepare the sample upsert once instead of once per row ([#281](https://github.com/bardesss/haelan/issues/281)) ([efad634](https://github.com/bardesss/haelan/commit/efad6344c208965f67fd5b66dbdab58485e8da68)), closes [#275](https://github.com/bardesss/haelan/issues/275)
* **core:** reclaim the write-ahead log a rebuild leaves behind ([#102](https://github.com/bardesss/haelan/issues/102)) ([3ba2dc2](https://github.com/bardesss/haelan/commit/3ba2dc255485ec93943ba835ac70a9fa4ddda701))
* **core:** refuse a date the calendar does not have, in all three methods ([#52](https://github.com/bardesss/haelan/issues/52)) ([d390a69](https://github.com/bardesss/haelan/commit/d390a69d43c738309f578df069a575cd0b7383ea))
* **core:** replay archived payloads in the order they were fetched ([#58](https://github.com/bardesss/haelan/issues/58)) ([360e809](https://github.com/bardesss/haelan/commit/360e809f9d123f9f618c0ab967d5c6674b00ebb9))
* **demo:** let the demo's clock run, so charts draw ([#224](https://github.com/bardesss/haelan/issues/224)) ([4bbc84c](https://github.com/bardesss/haelan/commit/4bbc84c29104f5b8d3e99c2adef60301e4362cf9))
* make pnpm start mean what the documentation says ([#24](https://github.com/bardesss/haelan/issues/24)) ([3efcf49](https://github.com/bardesss/haelan/commit/3efcf4985beb40f9354582379aed47f41020cd9a))
* raise the Node floor to 22.13, which pnpm 11 requires ([64aea91](https://github.com/bardesss/haelan/commit/64aea91b8acaf8b534a77d2c3c61a9d5f753c6f9))
* release-please can find its own releases again, so the version stops being fiction ([#135](https://github.com/bardesss/haelan/issues/135)) ([46660de](https://github.com/bardesss/haelan/commit/46660dedecf07493e2952278236d90b466ce4f4f))
* run the server on stock Node, and prove it at boot ([#23](https://github.com/bardesss/haelan/issues/23)) ([5660c6f](https://github.com/bardesss/haelan/commit/5660c6fa48d72ea0bd15b401dbd92a5f53804d94))
* **server:** an upload derives one day per batch, not eight ([#310](https://github.com/bardesss/haelan/issues/310)) ([cb2fd00](https://github.com/bardesss/haelan/commit/cb2fd0098892ddd82f5597a9609057cf897085e3))
* **server:** close four setup routes the README already called protected ([#36](https://github.com/bardesss/haelan/issues/36)) ([a6798c7](https://github.com/bardesss/haelan/commit/a6798c7cb62c831ebbc29f6d3f0caf007d143bd8))
* **server:** resolving a session stops being a write, so a boot rebuild cannot take the instance down ([#206](https://github.com/bardesss/haelan/issues/206)) ([47ac840](https://github.com/bardesss/haelan/commit/47ac840787cb17b64633e7ffc000212170cc009b))
* **server:** scope sync status and its event stream to the caller's person ([#66](https://github.com/bardesss/haelan/issues/66)) ([da9e49a](https://github.com/bardesss/haelan/commit/da9e49a0acab0d943c05484a9137d37d89e76707))
* **server:** the boot rebuild runs in its own process, not a thread that can crash the server ([#187](https://github.com/bardesss/haelan/issues/187)) ([7c57c15](https://github.com/bardesss/haelan/commit/7c57c15c64393dbd9b1561a35b605c64d3c14521))
* **server:** the TOOLS.md drift test compares content, not line endings ([#151](https://github.com/bardesss/haelan/issues/151)) ([911f69e](https://github.com/bardesss/haelan/commit/911f69e667c39cf4705884420362796fc3ed5b8e))
* set allowBuilds.esbuild to true for pnpm 11.22 compatibility ([246a4ec](https://github.com/bardesss/haelan/commit/246a4ec580cc79bae5f70623e44d5a56415aa57c))
* **site:** link the demo from the front page, and make its deep links work ([#222](https://github.com/bardesss/haelan/issues/222)) ([4d14d0f](https://github.com/bardesss/haelan/commit/4d14d0fbd9cf7dd8b664c74b484942a7f225439f))
* **site:** the hero wash and the cap band run edge to edge ([#226](https://github.com/bardesss/haelan/issues/226)) ([6aaafeb](https://github.com/bardesss/haelan/commit/6aaafeb6345bfd600856149e616808120b431ef9))
* **sync:** raise the intraday cap to a year, and make it self-healing ([#28](https://github.com/bardesss/haelan/issues/28)) ([5aa5055](https://github.com/bardesss/haelan/commit/5aa5055d3c5324699197856f1abe5bdad393c764))
* **sync:** repair gaps after downtime, and stop three silent failures ([#31](https://github.com/bardesss/haelan/issues/31)) ([482bfe4](https://github.com/bardesss/haelan/commit/482bfe4b0b81f279c40a14f0288dd62358b3d8c8))
* **sync:** stop the cursor at a response body we cannot read ([#46](https://github.com/bardesss/haelan/issues/46)) ([3d1aac9](https://github.com/bardesss/haelan/commit/3d1aac94f4d8a6b4105523d03e9905f5374b0772))
* **test:** charts stop animating in tests, so flush() stops waiting them out ([#153](https://github.com/bardesss/haelan/issues/153)) ([ab7faa3](https://github.com/bardesss/haelan/commit/ab7faa32ebfd6838358f82fac8a07d8cf5502fe1))
* **test:** close the databases two test files were abandoning ([#300](https://github.com/bardesss/haelan/issues/300)) ([821133a](https://github.com/bardesss/haelan/commit/821133adf79098882462bb917177f390bad2e6e4))
* **test:** flush() waits on progress, and can tell a settled page from one that never started ([#202](https://github.com/bardesss/haelan/issues/202)) ([b914b71](https://github.com/bardesss/haelan/commit/b914b71e511487a79708746de2a0b81d14cdfbfd)), closes [#193](https://github.com/bardesss/haelan/issues/193)
* **test:** the MCP stdio test stops timing startup with a reply's budget ([#160](https://github.com/bardesss/haelan/issues/160)) ([d3f5b8f](https://github.com/bardesss/haelan/commit/d3f5b8f6320f6bb358897e60e41c5fcbdd677ef8))
* **test:** the source-trace tests wait for the render, not for flush()'s guess ([#197](https://github.com/bardesss/haelan/issues/197)) ([d13c41c](https://github.com/bardesss/haelan/commit/d13c41c647568e7439d60054220367c69955074d))
* **test:** the trace card waits for the fallback, not for flush()'s guess ([#199](https://github.com/bardesss/haelan/issues/199)) ([ca4d6cb](https://github.com/bardesss/haelan/commit/ca4d6cbb8545d279a8b1b7843464b49c1de3207c))
* **test:** the workout and night pages wait for a condition, not for flush()'s guess ([#180](https://github.com/bardesss/haelan/issues/180)) ([5345129](https://github.com/bardesss/haelan/commit/534512982d53bb63980246b03c17ad9367378baa))
* the container asks testers to report somewhere that carries the script ([#235](https://github.com/bardesss/haelan/issues/235)) ([b962b4a](https://github.com/bardesss/haelan/commit/b962b4a71aab36b2c67bf9654fcfe5235ae28cc0))
* the LXC data directory takes the name upstream documents ([#231](https://github.com/bardesss/haelan/issues/231)) ([e966c42](https://github.com/bardesss/haelan/commit/e966c429ac34ac41e02c7f44e709df36b5a9f900))
* the M2e follow ups, plus a shutdown that actually stops ([#56](https://github.com/bardesss/haelan/issues/56)) ([570c698](https://github.com/bardesss/haelan/commit/570c698ca3454262aa6a003509e143a8dc61bb9b))
* the M4 review's findings — a killable sandbox, bounded results, and writes that cannot fail a read ([#166](https://github.com/bardesss/haelan/issues/166)) ([241dd1a](https://github.com/bardesss/haelan/commit/241dd1a5cb51a857de05fb136d2676c5d461d384))
* the password form on the profile card says where it begins ([#146](https://github.com/bardesss/haelan/issues/146)) ([7570de9](https://github.com/bardesss/haelan/commit/7570de96f7cb52db29046e2b9dcd6767ba094d08))
* the projection sweep was deleting live queries' databases ([#167](https://github.com/bardesss/haelan/issues/167)) ([67e770a](https://github.com/bardesss/haelan/commit/67e770a8ef8ec8108479a2a13a81ca8a9822acb0))
* the seeded demo directory is gitignored, and its password is typeable ([#128](https://github.com/bardesss/haelan/issues/128)) ([9f40a5a](https://github.com/bardesss/haelan/commit/9f40a5aaa2984aa9062651a1681fb447baa2a0a3))
* the staleness read leaves the hot path, and reaches an agent ([#248](https://github.com/bardesss/haelan/issues/248)) ([3431c3d](https://github.com/bardesss/haelan/commit/3431c3d455d3099418675bb11a4490f10d4e3f2e))
* three defects found walking the setup flow end to end ([#25](https://github.com/bardesss/haelan/issues/25)) ([926b616](https://github.com/bardesss/haelan/commit/926b6163481c8448f5b32c5ab8a54ee7d29c54f1))
* **tokens:** close the accessibility gaps the token suite could not see ([#30](https://github.com/bardesss/haelan/issues/30)) ([9ad9cd7](https://github.com/bardesss/haelan/commit/9ad9cd74c207d6d7b1aa2c4d75234b15c7db9fc2))
* **tokens:** renumber primitives by lightness, add sequential scale, widen contrast cover ([a1fe658](https://github.com/bardesss/haelan/commit/a1fe65848cfae3cd92a14195549f5fa3d33e7418))
* **tokens:** resolve --text- prefix collision between colours and type scale ([d6e0346](https://github.com/bardesss/haelan/commit/d6e0346f960fda092687965215f01d094274c527))
* update Node engine to &gt;=22.6 and add pnpm configuration ([93d418b](https://github.com/bardesss/haelan/commit/93d418bcbddc804062313a936e923d53a2010863))
* **web,tokens:** separate delta direction from tone, distinguish no-data from grid ([2e139cd](https://github.com/bardesss/haelan/commit/2e139cd2be17dd1c57b4af13a52781e4135d4d5f))
* **web:** active zone minutes are a score, so stop calling them minutes ([#195](https://github.com/bardesss/haelan/issues/195)) ([04ec6b0](https://github.com/bardesss/haelan/commit/04ec6b0cb5ec2a386b0b53b3c1a377478ee3f18c))
* **web:** anchor excluded HR markers at actual mean, guard tooltip nulls ([9c0de62](https://github.com/bardesss/haelan/commit/9c0de6212175f710900125828e16b9ca5c4817f4))
* **web:** chart tooltips escape the text a reader typed ([#157](https://github.com/bardesss/haelan/issues/157)) ([7f29b78](https://github.com/bardesss/haelan/commit/7f29b78dc097607b3d11690b7e8f7581a45c5be5))
* **web:** do not hide a card on an exclusion list that has not arrived ([#298](https://github.com/bardesss/haelan/issues/298)) ([7b6fba5](https://github.com/bardesss/haelan/commit/7b6fba5b734e801f735e4a99554884b1198d3050))
* **web:** extract night-mark decision to a testable pure function ([91d71a0](https://github.com/bardesss/haelan/commit/91d71a0de013126865058424ab8cda3bb6ac1717))
* **web:** make flush() wait on isFetching, not a wall clock budget ([#70](https://github.com/bardesss/haelan/issues/70)) ([e9cfa64](https://github.com/bardesss/haelan/commit/e9cfa64e437bf4ce44815e87a0919c9e64a7ac89))
* **web:** one author for token names, shared chart base, accessible charts ([0b90358](https://github.com/bardesss/haelan/commit/0b903583c5550e35fff5fd87f0148768023fef35))
* **web:** render naps within the schedule axis, use chartVar for stage swatches, memoise heatmap layout ([7459bd3](https://github.com/bardesss/haelan/commit/7459bd31215da0c8b46a7b2b8f7241d26a538703))
* **web:** restrict visualMap to the heatmap series, add a page smoke test ([a5db9dd](https://github.com/bardesss/haelan/commit/a5db9dda7012c564e7d02fab28037e6e26db3a50))
* **web:** the collapsed rail names its icons, and the stepper names the period instead of spelling its bounds ([#84](https://github.com/bardesss/haelan/issues/84)) ([cef9629](https://github.com/bardesss/haelan/commit/cef96293960a7d1c87290471b57fc710eba42049))
* **web:** the sparkline tooltip escapes the note a reader typed ([#177](https://github.com/bardesss/haelan/issues/177)) ([c5e2ee3](https://github.com/bardesss/haelan/commit/c5e2ee3d4830c1cfb58daca41e8bd534294d151f))
* **web:** the workout page's zone chart draws something ([#179](https://github.com/bardesss/haelan/issues/179)) ([39e4f72](https://github.com/bardesss/haelan/commit/39e4f72be118a48fe0f4e1db615324185244333d))


### Performance Improvements

* **core:** one date formatter per timezone, not one per probe ([#110](https://github.com/bardesss/haelan/issues/110)) ([40b6321](https://github.com/bardesss/haelan/commit/40b632196bff912ba86a7a6be604ee2874d61783))
* **sync:** sprint the recent window, and cap the types that cost the most ([#26](https://github.com/bardesss/haelan/issues/26)) ([55a0352](https://github.com/bardesss/haelan/commit/55a03520a38b883abd59c72a101f63f28450ab4a))

## [2.0.2](https://github.com/bardesss/haelan/compare/v2.0.1...v2.0.2) (2026-09-20)


### Bug Fixes

* **server:** an upload derives one day per batch, not eight ([#310](https://github.com/bardesss/haelan/issues/310)) ([cb2fd00](https://github.com/bardesss/haelan/commit/cb2fd0098892ddd82f5597a9609057cf897085e3))

## [2.0.1](https://github.com/bardesss/haelan/compare/v2.0.0...v2.0.1) (2026-09-20)


### Bug Fixes

* **android:** system bar insets, a header, and Obtainium's own badge ([#307](https://github.com/bardesss/haelan/issues/307)) ([5145353](https://github.com/bardesss/haelan/commit/5145353d6b59dfeb5929b941a8ae39bd5abb1a26))

## [2.0.0](https://github.com/bardesss/haelan/compare/v1.40.2...v2.0.0) (2026-09-20)


### Features

* a household can run haelan without a Google Cloud project ([#305](https://github.com/bardesss/haelan/issues/305)) ([ce82467](https://github.com/bardesss/haelan/commit/ce8246711a6ec27a5def3e4cb3b559a0d5ad8970))

## [1.40.2](https://github.com/bardesss/haelan/compare/v1.40.1...v1.40.2) (2026-09-20)


### Bug Fixes

* **test:** close the databases two test files were abandoning ([#300](https://github.com/bardesss/haelan/issues/300)) ([821133a](https://github.com/bardesss/haelan/commit/821133adf79098882462bb917177f390bad2e6e4))

## [1.40.1](https://github.com/bardesss/haelan/compare/v1.40.0...v1.40.1) (2026-09-19)


### Bug Fixes

* **web:** do not hide a card on an exclusion list that has not arrived ([#298](https://github.com/bardesss/haelan/issues/298)) ([7b6fba5](https://github.com/bardesss/haelan/commit/7b6fba5b734e801f735e4a99554884b1198d3050))

## [1.40.0](https://github.com/bardesss/haelan/compare/v1.39.0...v1.40.0) (2026-09-19)


### Features

* a recovery index, haelan's own version of a score no API will hand over ([#296](https://github.com/bardesss/haelan/issues/296)) ([a9e0ab3](https://github.com/bardesss/haelan/commit/a9e0ab35a9814cc6d584b3c73f6ce6331ab2da91))

## [1.39.0](https://github.com/bardesss/haelan/compare/v1.38.1...v1.39.0) (2026-09-19)


### Features

* **web:** a card with nothing to show renders nothing at all ([#293](https://github.com/bardesss/haelan/issues/293)) ([cea5f18](https://github.com/bardesss/haelan/commit/cea5f185a7fa7564f9098e4b00fbabc34aead370))
* **web:** the rebuild notice says how old it is ([#295](https://github.com/bardesss/haelan/issues/295)) ([e664c26](https://github.com/bardesss/haelan/commit/e664c262cff4d73c4ca71654a83cf85431b33143))

## [1.38.1](https://github.com/bardesss/haelan/compare/v1.38.0...v1.38.1) (2026-09-19)


### Bug Fixes

* **core,web:** say when a rebuild produced nothing, and stop the hook-timeout flake ([#291](https://github.com/bardesss/haelan/issues/291)) ([d1c8c38](https://github.com/bardesss/haelan/commit/d1c8c383ed290c16525c03925c8b9c9164392741))

## [1.38.0](https://github.com/bardesss/haelan/compare/v1.37.2...v1.38.0) (2026-09-19)


### Features

* **core,server,web:** a person whose rebuild failed is finally told so ([#285](https://github.com/bardesss/haelan/issues/285)) ([e91fe35](https://github.com/bardesss/haelan/commit/e91fe352db91ccf4b843fef75531deb49737403c))
* **core:** one unreplayable page costs that page, not the whole archive ([#288](https://github.com/bardesss/haelan/issues/288)) ([7dfd3ad](https://github.com/bardesss/haelan/commit/7dfd3adc43bf6598a6031eaf94f120807abd4f61))
* **web:** one control row line on a phone, and sync moved to the shell ([#287](https://github.com/bardesss/haelan/issues/287)) ([c95c811](https://github.com/bardesss/haelan/commit/c95c81167dcd78b3be20b149d71cacf4c3fa19b8))

## [1.37.2](https://github.com/bardesss/haelan/compare/v1.37.1...v1.37.2) (2026-09-18)


### Bug Fixes

* **core:** insert a day's derived rows in chunks, not one statement each ([#283](https://github.com/bardesss/haelan/issues/283)) ([37fb04e](https://github.com/bardesss/haelan/commit/37fb04e9cefba3392fc139b4b2308def9b2c05fc)), closes [#275](https://github.com/bardesss/haelan/issues/275)

## [1.37.1](https://github.com/bardesss/haelan/compare/v1.37.0...v1.37.1) (2026-09-18)


### Bug Fixes

* **core:** prepare the sample upsert once instead of once per row ([#281](https://github.com/bardesss/haelan/issues/281)) ([efad634](https://github.com/bardesss/haelan/commit/efad6344c208965f67fd5b66dbdab58485e8da68)), closes [#275](https://github.com/bardesss/haelan/issues/275)

## [1.37.0](https://github.com/bardesss/haelan/compare/v1.36.1...v1.37.0) (2026-09-18)


### Features

* say which of your sources wins a contested day ([#279](https://github.com/bardesss/haelan/issues/279)) ([7ec89bb](https://github.com/bardesss/haelan/commit/7ec89bb6375ae4794f12f35575782d35bde4c601))

## [1.36.1](https://github.com/bardesss/haelan/compare/v1.36.0...v1.36.1) (2026-09-18)


### Bug Fixes

* **core:** a body that repeats a session no longer costs a person their rebuild ([#277](https://github.com/bardesss/haelan/issues/277)) ([cacc225](https://github.com/bardesss/haelan/commit/cacc22525405aa70c19e56a0240b465915e8c976))

## [1.36.0](https://github.com/bardesss/haelan/compare/v1.35.0...v1.36.0) (2026-09-17)


### Features

* the members card says who the admin is, and how each member is doing ([#271](https://github.com/bardesss/haelan/issues/271)) ([f59d2fa](https://github.com/bardesss/haelan/commit/f59d2fa4ca1b237c2ebb5df59b05dfb631a9ca2e))

## [1.35.0](https://github.com/bardesss/haelan/compare/v1.34.0...v1.35.0) (2026-09-17)


### Features

* tell an admin when a newer release is out, if they ask for it ([#269](https://github.com/bardesss/haelan/issues/269)) ([d30ddff](https://github.com/bardesss/haelan/commit/d30ddff0398bbfb87174a2b9ed1d95e2b33d13ef))

## [1.34.0](https://github.com/bardesss/haelan/compare/v1.33.0...v1.34.0) (2026-09-17)


### Features

* **web:** settings split into your account and this instance ([#267](https://github.com/bardesss/haelan/issues/267)) ([e9efd2c](https://github.com/bardesss/haelan/commit/e9efd2ca1251c368b031d3e40d59a9682ad5a8a0))

## [1.33.0](https://github.com/bardesss/haelan/compare/v1.32.0...v1.33.0) (2026-09-17)


### Features

* **web:** a readable sessions list, a fitted sleep axis, and a rail that follows the pages you keep ([#265](https://github.com/bardesss/haelan/issues/265)) ([97b4d53](https://github.com/bardesss/haelan/commit/97b4d53132e3f8305448df474f3d2f0b54262ef5))

## [1.32.0](https://github.com/bardesss/haelan/compare/v1.31.0...v1.32.0) (2026-09-17)


### Features

* **web:** a day tile says how that day sat against your own usual ([#262](https://github.com/bardesss/haelan/issues/262)) ([3072a58](https://github.com/bardesss/haelan/commit/3072a586d950f8c748478b10011bf31e79a6e22a))

## [1.31.0](https://github.com/bardesss/haelan/compare/v1.30.0...v1.31.0) (2026-09-17)


### Features

* **web:** the project links and the version move into a Settings card ([#260](https://github.com/bardesss/haelan/issues/260)) ([e014c2a](https://github.com/bardesss/haelan/commit/e014c2ad5e8451194cc29da69b7ff87c1589cdf1))

## [1.30.0](https://github.com/bardesss/haelan/compare/v1.29.0...v1.30.0) (2026-09-16)


### Features

* **web:** tiles that are tiles, lists that stop at a measure, and figures that say what they are ([#258](https://github.com/bardesss/haelan/issues/258)) ([00a8855](https://github.com/bardesss/haelan/commit/00a88553749dbe84c0ef141a599e92ba14eabdda))

## [1.29.0](https://github.com/bardesss/haelan/compare/v1.28.0...v1.29.0) (2026-09-16)


### Features

* the records a session holds, and the device that set a record ([#256](https://github.com/bardesss/haelan/issues/256)) ([a4d6515](https://github.com/bardesss/haelan/commit/a4d6515b0f725d29b6172df7ba9baf7e027cb11d))

## [1.28.0](https://github.com/bardesss/haelan/compare/v1.27.0...v1.28.0) (2026-09-16)


### Features

* the all-time page, and what only the archive can answer ([#253](https://github.com/bardesss/haelan/issues/253)) ([6da32e3](https://github.com/bardesss/haelan/commit/6da32e383a8efaa16f15ef23d7f0c14d69a30212))

## [1.27.0](https://github.com/bardesss/haelan/compare/v1.26.1...v1.27.0) (2026-09-15)


### Features

* a source that stopped inside the range says so on the page ([#250](https://github.com/bardesss/haelan/issues/250)) ([52c754b](https://github.com/bardesss/haelan/commit/52c754b7676555b706f0f9f12834298c2564745b))

## [1.26.1](https://github.com/bardesss/haelan/compare/v1.26.0...v1.26.1) (2026-09-15)


### Bug Fixes

* the staleness read leaves the hot path, and reaches an agent ([#248](https://github.com/bardesss/haelan/issues/248)) ([3431c3d](https://github.com/bardesss/haelan/commit/3431c3d455d3099418675bb11a4490f10d4e3f2e))

## [1.26.0](https://github.com/bardesss/haelan/compare/v1.25.0...v1.26.0) (2026-09-15)


### Features

* a source that has stopped reporting says so ([#246](https://github.com/bardesss/haelan/issues/246)) ([517c2da](https://github.com/bardesss/haelan/commit/517c2dad7345a80391d3fbe5a472c4ce73a5aaa6))

## [1.25.0](https://github.com/bardesss/haelan/compare/v1.24.0...v1.25.0) (2026-09-15)


### Features

* the maintenance card can download the latest backup ([#243](https://github.com/bardesss/haelan/issues/243)) ([bc990ad](https://github.com/bardesss/haelan/commit/bc990adcb285ae28c75fc70a05ee4da673452454))

## [1.24.0](https://github.com/bardesss/haelan/compare/v1.23.0...v1.24.0) (2026-09-15)


### Features

* **web:** M7, the small screen ([#241](https://github.com/bardesss/haelan/issues/241)) ([e411caa](https://github.com/bardesss/haelan/commit/e411caaa1d26055536182fa48dd660b0f57a179e))

## [1.23.0](https://github.com/bardesss/haelan/compare/v1.22.3...v1.23.0) (2026-09-14)


### Features

* the landing page's screenshots open full size, and cannot drift from the README ([#239](https://github.com/bardesss/haelan/issues/239)) ([4e5e65b](https://github.com/bardesss/haelan/commit/4e5e65b9ccd7b6d89dfde36102cadd4300dd600b))

## [1.22.3](https://github.com/bardesss/haelan/compare/v1.22.2...v1.22.3) (2026-09-14)


### Bug Fixes

* better-sqlite3 13, and the Node floor that actually made it fail ([#234](https://github.com/bardesss/haelan/issues/234)) ([5d39052](https://github.com/bardesss/haelan/commit/5d39052867a7435de7b9809b808161f3e984165c))

## [1.22.2](https://github.com/bardesss/haelan/compare/v1.22.1...v1.22.2) (2026-09-14)


### Bug Fixes

* the container asks testers to report somewhere that carries the script ([#235](https://github.com/bardesss/haelan/issues/235)) ([b962b4a](https://github.com/bardesss/haelan/commit/b962b4a71aab36b2c67bf9654fcfe5235ae28cc0))

## [1.22.1](https://github.com/bardesss/haelan/compare/v1.22.0...v1.22.1) (2026-09-14)


### Bug Fixes

* the LXC data directory takes the name upstream documents ([#231](https://github.com/bardesss/haelan/issues/231)) ([e966c42](https://github.com/bardesss/haelan/commit/e966c429ac34ac41e02c7f44e709df36b5a9f900))

## [1.22.0](https://github.com/bardesss/haelan/compare/v1.21.3...v1.22.0) (2026-09-14)


### Features

* haelan installs into a Proxmox LXC without Docker ([#229](https://github.com/bardesss/haelan/issues/229)) ([d957716](https://github.com/bardesss/haelan/commit/d957716893fc51e04aea734de354eb7566f02567))

## [1.21.3](https://github.com/bardesss/haelan/compare/v1.21.2...v1.21.3) (2026-09-14)


### Bug Fixes

* **site:** the hero wash and the cap band run edge to edge ([#226](https://github.com/bardesss/haelan/issues/226)) ([6aaafeb](https://github.com/bardesss/haelan/commit/6aaafeb6345bfd600856149e616808120b431ef9))

## [1.21.2](https://github.com/bardesss/haelan/compare/v1.21.1...v1.21.2) (2026-09-14)


### Bug Fixes

* **demo:** let the demo's clock run, so charts draw ([#224](https://github.com/bardesss/haelan/issues/224)) ([4bbc84c](https://github.com/bardesss/haelan/commit/4bbc84c29104f5b8d3e99c2adef60301e4362cf9))

## [1.21.1](https://github.com/bardesss/haelan/compare/v1.21.0...v1.21.1) (2026-09-14)


### Bug Fixes

* **site:** link the demo from the front page, and make its deep links work ([#222](https://github.com/bardesss/haelan/issues/222)) ([4d14d0f](https://github.com/bardesss/haelan/commit/4d14d0fbd9cf7dd8b664c74b484942a7f225439f))

## [1.21.0](https://github.com/bardesss/haelan/compare/v1.20.0...v1.21.0) (2026-09-14)


### Features

* **demo:** a browsable demo, recorded from the real app and served as static files ([#215](https://github.com/bardesss/haelan/issues/215)) ([7c62858](https://github.com/bardesss/haelan/commit/7c62858773bfe021cb49e5b0815130495c910c7b))

## [1.20.0](https://github.com/bardesss/haelan/compare/v1.19.0...v1.20.0) (2026-09-13)


### Features

* **site:** a landing page, published to GitHub Pages on every release ([#212](https://github.com/bardesss/haelan/issues/212)) ([b716193](https://github.com/bardesss/haelan/commit/b7161938a9ea4e2933806d41ef055a98ab7a9762))

## [1.19.0](https://github.com/bardesss/haelan/compare/v1.18.0...v1.19.0) (2026-09-13)


### Features

* **web:** four bands of active minutes that actually partition the day ([#210](https://github.com/bardesss/haelan/issues/210)) ([5f3a891](https://github.com/bardesss/haelan/commit/5f3a89141662344b76a19711b22ed5a1b943797d))

## [1.18.0](https://github.com/bardesss/haelan/compare/v1.17.1...v1.18.0) (2026-09-13)


### Features

* how many backups to keep, and how often, become settings rather than variables ([#205](https://github.com/bardesss/haelan/issues/205)) ([b2cd24b](https://github.com/bardesss/haelan/commit/b2cd24bb17f4db3537c2227975944f4ced980946)), closes [#150](https://github.com/bardesss/haelan/issues/150)

## [1.17.1](https://github.com/bardesss/haelan/compare/v1.17.0...v1.17.1) (2026-09-13)


### Bug Fixes

* **server:** resolving a session stops being a write, so a boot rebuild cannot take the instance down ([#206](https://github.com/bardesss/haelan/issues/206)) ([47ac840](https://github.com/bardesss/haelan/commit/47ac840787cb17b64633e7ffc000212170cc009b))

## [1.17.0](https://github.com/bardesss/haelan/compare/v1.16.1...v1.17.0) (2026-09-13)


### Features

* **web:** a weekly cardio load target and an acute to chronic workload ratio ([#203](https://github.com/bardesss/haelan/issues/203)) ([4f9b5a9](https://github.com/bardesss/haelan/commit/4f9b5a9095c575e977cdb901e2d3b7ac3e3dcf58))


### Bug Fixes

* **test:** flush() waits on progress, and can tell a settled page from one that never started ([#202](https://github.com/bardesss/haelan/issues/202)) ([b914b71](https://github.com/bardesss/haelan/commit/b914b71e511487a79708746de2a0b81d14cdfbfd)), closes [#193](https://github.com/bardesss/haelan/issues/193)

## [1.16.1](https://github.com/bardesss/haelan/compare/v1.16.0...v1.16.1) (2026-09-13)


### Bug Fixes

* **test:** the trace card waits for the fallback, not for flush()'s guess ([#199](https://github.com/bardesss/haelan/issues/199)) ([ca4d6cb](https://github.com/bardesss/haelan/commit/ca4d6cbb8545d279a8b1b7843464b49c1de3207c))

## [1.16.0](https://github.com/bardesss/haelan/compare/v1.15.3...v1.16.0) (2026-09-13)


### Features

* Haelan's own cardio load, and the per-split heart rate the watch never wrote ([#191](https://github.com/bardesss/haelan/issues/191)) ([dd4a15a](https://github.com/bardesss/haelan/commit/dd4a15afc2d8837d2a46f5a94bf8294572354192))


### Bug Fixes

* **test:** the source-trace tests wait for the render, not for flush()'s guess ([#197](https://github.com/bardesss/haelan/issues/197)) ([d13c41c](https://github.com/bardesss/haelan/commit/d13c41c647568e7439d60054220367c69955074d))

## [1.15.3](https://github.com/bardesss/haelan/compare/v1.15.2...v1.15.3) (2026-09-13)


### Bug Fixes

* **web:** active zone minutes are a score, so stop calling them minutes ([#195](https://github.com/bardesss/haelan/issues/195)) ([04ec6b0](https://github.com/bardesss/haelan/commit/04ec6b0cb5ec2a386b0b53b3c1a377478ee3f18c))

## [1.15.2](https://github.com/bardesss/haelan/compare/v1.15.1...v1.15.2) (2026-09-13)


### Bug Fixes

* **server:** the boot rebuild runs in its own process, not a thread that can crash the server ([#187](https://github.com/bardesss/haelan/issues/187)) ([7c57c15](https://github.com/bardesss/haelan/commit/7c57c15c64393dbd9b1561a35b605c64d3c14521))

## [1.15.1](https://github.com/bardesss/haelan/compare/v1.15.0...v1.15.1) (2026-09-13)


### Bug Fixes

* **ci:** cut the release with the workflow's own token, not the PAT ([#184](https://github.com/bardesss/haelan/issues/184)) ([dd66111](https://github.com/bardesss/haelan/commit/dd6611155283ad12aac217b39937e39a450332e0))
* **ci:** the release is a draft until its image is on the registry ([#183](https://github.com/bardesss/haelan/issues/183)) ([1b6e3ec](https://github.com/bardesss/haelan/commit/1b6e3ec154402f46d3f57418caa921dca8bfc149))

## [1.15.0](https://github.com/bardesss/haelan/compare/v1.14.1...v1.15.0) (2026-09-13)


### Features

* **web:** distance and floors draw a labelled bar chart, side by side ([#181](https://github.com/bardesss/haelan/issues/181)) ([bf5620c](https://github.com/bardesss/haelan/commit/bf5620c3675c26bccb8d192716bf15b8d52e19f9))

## [1.14.1](https://github.com/bardesss/haelan/compare/v1.14.0...v1.14.1) (2026-09-13)


### Bug Fixes

* **test:** the workout and night pages wait for a condition, not for flush()'s guess ([#180](https://github.com/bardesss/haelan/issues/180)) ([5345129](https://github.com/bardesss/haelan/commit/534512982d53bb63980246b03c17ad9367378baa))
* **web:** the sparkline tooltip escapes the note a reader typed ([#177](https://github.com/bardesss/haelan/issues/177)) ([c5e2ee3](https://github.com/bardesss/haelan/commit/c5e2ee3d4830c1cfb58daca41e8bd534294d151f))
* **web:** the workout page's zone chart draws something ([#179](https://github.com/bardesss/haelan/issues/179)) ([39e4f72](https://github.com/bardesss/haelan/commit/39e4f72be118a48fe0f4e1db615324185244333d))

## [1.14.0](https://github.com/bardesss/haelan/compare/v1.13.0...v1.14.0) (2026-09-13)


### Features

* **web:** the night page, and M8 closes with it ([#174](https://github.com/bardesss/haelan/issues/174)) ([f2bd818](https://github.com/bardesss/haelan/commit/f2bd818d0938e0955fb1ff7d0351ee082c2db3e0))

## [1.13.0](https://github.com/bardesss/haelan/compare/v1.12.1...v1.13.0) (2026-09-12)


### Features

* **web:** the workout page, and the exclude control no browser could reach ([#172](https://github.com/bardesss/haelan/issues/172)) ([8fd36d5](https://github.com/bardesss/haelan/commit/8fd36d5b7f6c2392ac82b2293b3e82f49b4b9f93))

## [1.12.1](https://github.com/bardesss/haelan/compare/v1.12.0...v1.12.1) (2026-09-12)


### Bug Fixes

* the projection sweep was deleting live queries' databases ([#167](https://github.com/bardesss/haelan/issues/167)) ([67e770a](https://github.com/bardesss/haelan/commit/67e770a8ef8ec8108479a2a13a81ca8a9822acb0))

## [1.12.0](https://github.com/bardesss/haelan/compare/v1.11.0...v1.12.0) (2026-09-12)


### Features

* sql_query, over a projection nothing else is in ([#164](https://github.com/bardesss/haelan/issues/164)) ([79e8b2d](https://github.com/bardesss/haelan/commit/79e8b2d2a3e89c80fa5c589a8b60080c855d4720))


### Bug Fixes

* the M4 review's findings — a killable sandbox, bounded results, and writes that cannot fail a read ([#166](https://github.com/bardesss/haelan/issues/166)) ([241dd1a](https://github.com/bardesss/haelan/commit/241dd1a5cb51a857de05fb136d2676c5d461d384))

## [1.11.0](https://github.com/bardesss/haelan/compare/v1.10.0...v1.11.0) (2026-09-12)


### Features

* **web:** the mark is drawn from the tokens, and worn everywhere ([#162](https://github.com/bardesss/haelan/issues/162)) ([32d27ec](https://github.com/bardesss/haelan/commit/32d27ece7036fb4cb6f5171de761c9e387039308))

## [1.10.0](https://github.com/bardesss/haelan/compare/v1.9.1...v1.10.0) (2026-09-12)


### Features

* the agent surface over HTTP, behind a token that belongs to one person ([#159](https://github.com/bardesss/haelan/issues/159)) ([df7a3e2](https://github.com/bardesss/haelan/commit/df7a3e241e8b93df507484947a840b7881669558))

## [1.9.1](https://github.com/bardesss/haelan/compare/v1.9.0...v1.9.1) (2026-09-12)


### Bug Fixes

* **test:** the MCP stdio test stops timing startup with a reply's budget ([#160](https://github.com/bardesss/haelan/issues/160)) ([d3f5b8f](https://github.com/bardesss/haelan/commit/d3f5b8f6320f6bb358897e60e41c5fcbdd677ef8))
* **web:** chart tooltips escape the text a reader typed ([#157](https://github.com/bardesss/haelan/issues/157)) ([7f29b78](https://github.com/bardesss/haelan/commit/7f29b78dc097607b3d11690b7e8f7581a45c5be5))

## [1.9.0](https://github.com/bardesss/haelan/compare/v1.8.1...v1.9.0) (2026-09-12)


### Features

* **web:** every chart says which day and what value, on hover ([#154](https://github.com/bardesss/haelan/issues/154)) ([82e758d](https://github.com/bardesss/haelan/commit/82e758d48d911d268ae32da9909bbbc1d39a4a35))


### Bug Fixes

* **test:** charts stop animating in tests, so flush() stops waiting them out ([#153](https://github.com/bardesss/haelan/issues/153)) ([ab7faa3](https://github.com/bardesss/haelan/commit/ab7faa32ebfd6838358f82fac8a07d8cf5502fe1))

## [1.8.1](https://github.com/bardesss/haelan/compare/v1.8.0...v1.8.1) (2026-09-12)


### Bug Fixes

* **server:** the TOOLS.md drift test compares content, not line endings ([#151](https://github.com/bardesss/haelan/issues/151)) ([911f69e](https://github.com/bardesss/haelan/commit/911f69e667c39cf4705884420362796fc3ed5b8e))

## [1.8.0](https://github.com/bardesss/haelan/compare/v1.7.1...v1.8.0) (2026-09-12)


### Features

* **web:** settings puts its narrow sections side by side ([#148](https://github.com/bardesss/haelan/issues/148)) ([8c82dd0](https://github.com/bardesss/haelan/commit/8c82dd07b5b212c2ddf0dbc3d9ded49e36633c67))

## [1.7.1](https://github.com/bardesss/haelan/compare/v1.7.0...v1.7.1) (2026-09-12)


### Bug Fixes

* the password form on the profile card says where it begins ([#146](https://github.com/bardesss/haelan/issues/146)) ([7570de9](https://github.com/bardesss/haelan/commit/7570de96f7cb52db29046e2b9dcd6767ba094d08))

## [1.7.0](https://github.com/bardesss/haelan/compare/v1.6.0...v1.7.0) (2026-09-12)


### Features

* **server:** thirteen tools and an MCP server on stdio ([#144](https://github.com/bardesss/haelan/issues/144)) ([0faee79](https://github.com/bardesss/haelan/commit/0faee798f8caa33c9fe36524843fb8e199b97b2e))

## [1.6.0](https://github.com/bardesss/haelan/compare/v1.5.0...v1.6.0) (2026-09-11)


### Features

* **core:** the detail page spine, and the archive re-mapped onto it ([#141](https://github.com/bardesss/haelan/issues/141)) ([3eb7ff7](https://github.com/bardesss/haelan/commit/3eb7ff7dcd016a79163bf12e9f63dc0ec45f1e42))

## [1.5.0](https://github.com/bardesss/haelan/compare/v1.4.0...v1.5.0) (2026-09-11)


### Features

* **core:** the query layer M4a's agent surfaces read through ([#138](https://github.com/bardesss/haelan/issues/138)) ([73de283](https://github.com/bardesss/haelan/commit/73de28374a0af671d341cccb0a5369520c590e86))

## [1.4.0](https://github.com/bardesss/haelan/compare/v1.3.0...v1.4.0) (2026-09-11)


### Features

* an account's name, username, timezone and password can be changed after it is created ([#136](https://github.com/bardesss/haelan/issues/136)) ([b6153bf](https://github.com/bardesss/haelan/commit/b6153bf6b0325f9abab48bf9ffdb686ff76740f9))


### Bug Fixes

* release-please can find its own releases again, so the version stops being fiction ([#135](https://github.com/bardesss/haelan/issues/135)) ([46660de](https://github.com/bardesss/haelan/commit/46660dedecf07493e2952278236d90b466ce4f4f))

## [1.3.0](https://github.com/bardesss/haelan/compare/v1.2.0...v1.3.0) (2026-09-11)


### Features

* a console tool for the password reset this app has never had ([#131](https://github.com/bardesss/haelan/issues/131)) ([21cdf17](https://github.com/bardesss/haelan/commit/21cdf17e26abdd9bb16d8119751c8e426e6e0005))
* **core:** a browser safe metrics subpath, so pages stop copying the catalogue ([#69](https://github.com/bardesss/haelan/issues/69)) ([24cf29d](https://github.com/bardesss/haelan/commit/24cf29de264b0734ab92843dad7c9cd51693fd19))
* **core:** M1a store, schema, credentials and raw archive ([#12](https://github.com/bardesss/haelan/issues/12)) ([5995f8e](https://github.com/bardesss/haelan/commit/5995f8e7f862c36c6d3c4cdc002b462513917500))
* **core:** M1b API client, catalogue and field mapping ([#14](https://github.com/bardesss/haelan/issues/14)) ([d9f1088](https://github.com/bardesss/haelan/commit/d9f10882d2513db8b4be5cbed04a640d18f611fb))
* **core:** M1c sync engine, day aligned windows and per row sources ([#19](https://github.com/bardesss/haelan/issues/19)) ([885551a](https://github.com/bardesss/haelan/commit/885551a47f34c416572d2d0f03222bcaf5098f56))
* **core:** M2a metric catalogue, daily rollups and the derive queue ([#38](https://github.com/bardesss/haelan/issues/38)) ([21e4801](https://github.com/bardesss/haelan/commit/21e480155b5a25e1e9c743568a815cca269f83bd))
* **core:** M2b source priority, merged daily rows and overrides at derivation ([#45](https://github.com/bardesss/haelan/issues/45)) ([9c5c4fb](https://github.com/bardesss/haelan/commit/9c5c4fbed6aac840b2ee60e6b8b5f2ada1d38e7e))
* **core:** M2c sleep derivation, night assembly and nap detection ([#50](https://github.com/bardesss/haelan/issues/50)) ([182a726](https://github.com/bardesss/haelan/commit/182a726b7e66310084db6b2a6e40e2ff1dd544dd))
* **core:** M2d baselines, insight suppression and the person bound query layer ([#51](https://github.com/bardesss/haelan/issues/51)) ([9be53d1](https://github.com/bardesss/haelan/commit/9be53d1ece4b64784e5eaf6c298ab473925fae88))
* **core:** M2e rebuild from tier 1 with re-resolved source identity ([#55](https://github.com/bardesss/haelan/issues/55)) ([d746833](https://github.com/bardesss/haelan/commit/d7468339f1d4f87505b6a50d81f28f316b948c18))
* M1d wizard, accounts and the setup flow ([#21](https://github.com/bardesss/haelan/issues/21)) ([9254125](https://github.com/bardesss/haelan/commit/92541255a45a1fa510742e3365f78ce4699ee57b))
* **probe:** M0 auth probe, answers scope, field paths and volume ([#11](https://github.com/bardesss/haelan/issues/11)) ([3f17ebc](https://github.com/bardesss/haelan/commit/3f17ebcd9ee35e8c447d6beffaa02e7ed6b35045))
* **server:** M3b-2 HTTP surface, ten person bound reads behind one guard ([#67](https://github.com/bardesss/haelan/issues/67)) ([15c8a8b](https://github.com/bardesss/haelan/commit/15c8a8bf40d92b572d34eee4d0f8473e868e99ce))
* **tokens:** chart tokens with enforced colour blindness and contrast checks ([1f6f468](https://github.com/bardesss/haelan/commit/1f6f4688908c666a0c1a6e156d1ed6e6c010b1d3))
* **tokens:** colour conversion, cvd simulation and contrast ([7bcc2bb](https://github.com/bardesss/haelan/commit/7bcc2bb8b665b3eefd352e3b4bc676f3c9b599f9))
* **tokens:** emit css custom properties for both themes ([36c031c](https://github.com/bardesss/haelan/commit/36c031c41a218be1abdc90190df846715a13dac9))
* **tokens:** primitive and semantic layers for both themes ([800cfc5](https://github.com/bardesss/haelan/commit/800cfc58a5147f35e51e7e0db1bef1dc0be9c5b4))
* **tokens:** raise the type scale floor to 12px ([b0426ac](https://github.com/bardesss/haelan/commit/b0426ac734771b3fac5711b92ef682c955ea4fd1))
* **web:** app shell built from semantic tokens only ([268aa9c](https://github.com/bardesss/haelan/commit/268aa9caa36a37b79e3e2160c41bf19460cf6706))
* **web:** dashboard and sleep reference pages with styling spec ([3e2dd33](https://github.com/bardesss/haelan/commit/3e2dd337201aca16d2b9afc190b6c8850d2aa4ed))
* **web:** deterministic fixtures, sparkline and heart rate range chart ([77d9a8f](https://github.com/bardesss/haelan/commit/77d9a8f34cd75e803f0cb9314ec3acac1034488f))
* **web:** hypnogram, sleep schedule and activity heatmap ([d1dd9a4](https://github.com/bardesss/haelan/commit/d1dd9a4deb60c01d444fd6dcfbda1f515e005796))
* **web:** M3a web foundations, so the reader can get in and the pages have something to stand on ([#64](https://github.com/bardesss/haelan/issues/64)) ([bef38a4](https://github.com/bardesss/haelan/commit/bef38a437513a008cad68899d9e7d65e972924e5))
* **web:** M3d-1 page spine, and the Dashboard reading real data ([#68](https://github.com/bardesss/haelan/issues/68)) ([ff00bed](https://github.com/bardesss/haelan/commit/ff00bed6eb06c6c1d81bf94a5191c1f605f7bca6))
* **web:** M3d-2 Activity, Sleep and Recovery, on one card that cannot lie ([#71](https://github.com/bardesss/haelan/issues/71)) ([bb0eca4](https://github.com/bardesss/haelan/commit/bb0eca4b3409a4c79bfffffcd77ff1569a651a1c))
* **web:** real nav icons, no underline, larger type scale ([ee5eb05](https://github.com/bardesss/haelan/commit/ee5eb05fb3b7e5a1cf95858f7ca72ea406a7242c))
* **web:** rebrand to haelan and finish the app shell ([#10](https://github.com/bardesss/haelan/issues/10)) ([892e291](https://github.com/bardesss/haelan/commit/892e29171da50b9e5157749f2873a05febdc052b))
* **web:** resolve chart colours from tokens at render time ([f975be7](https://github.com/bardesss/haelan/commit/f975be714b5a27a7be3487c88ffba296dd61fbcf))


### Bug Fixes

* close the M2 audit findings before M3 begins ([#62](https://github.com/bardesss/haelan/issues/62)) ([2ad42d4](https://github.com/bardesss/haelan/commit/2ad42d44d09ea61899c14711bf8034cc42aa3e94))
* **core:** reclaim the write-ahead log a rebuild leaves behind ([#102](https://github.com/bardesss/haelan/issues/102)) ([3ba2dc2](https://github.com/bardesss/haelan/commit/3ba2dc255485ec93943ba835ac70a9fa4ddda701))
* **core:** refuse a date the calendar does not have, in all three methods ([#52](https://github.com/bardesss/haelan/issues/52)) ([d390a69](https://github.com/bardesss/haelan/commit/d390a69d43c738309f578df069a575cd0b7383ea))
* **core:** replay archived payloads in the order they were fetched ([#58](https://github.com/bardesss/haelan/issues/58)) ([360e809](https://github.com/bardesss/haelan/commit/360e809f9d123f9f618c0ab967d5c6674b00ebb9))
* make pnpm start mean what the documentation says ([#24](https://github.com/bardesss/haelan/issues/24)) ([3efcf49](https://github.com/bardesss/haelan/commit/3efcf4985beb40f9354582379aed47f41020cd9a))
* raise the Node floor to 22.13, which pnpm 11 requires ([64aea91](https://github.com/bardesss/haelan/commit/64aea91b8acaf8b534a77d2c3c61a9d5f753c6f9))
* run the server on stock Node, and prove it at boot ([#23](https://github.com/bardesss/haelan/issues/23)) ([5660c6f](https://github.com/bardesss/haelan/commit/5660c6fa48d72ea0bd15b401dbd92a5f53804d94))
* **server:** close four setup routes the README already called protected ([#36](https://github.com/bardesss/haelan/issues/36)) ([a6798c7](https://github.com/bardesss/haelan/commit/a6798c7cb62c831ebbc29f6d3f0caf007d143bd8))
* **server:** scope sync status and its event stream to the caller's person ([#66](https://github.com/bardesss/haelan/issues/66)) ([da9e49a](https://github.com/bardesss/haelan/commit/da9e49a0acab0d943c05484a9137d37d89e76707))
* set allowBuilds.esbuild to true for pnpm 11.22 compatibility ([246a4ec](https://github.com/bardesss/haelan/commit/246a4ec580cc79bae5f70623e44d5a56415aa57c))
* **sync:** raise the intraday cap to a year, and make it self-healing ([#28](https://github.com/bardesss/haelan/issues/28)) ([5aa5055](https://github.com/bardesss/haelan/commit/5aa5055d3c5324699197856f1abe5bdad393c764))
* **sync:** repair gaps after downtime, and stop three silent failures ([#31](https://github.com/bardesss/haelan/issues/31)) ([482bfe4](https://github.com/bardesss/haelan/commit/482bfe4b0b81f279c40a14f0288dd62358b3d8c8))
* **sync:** stop the cursor at a response body we cannot read ([#46](https://github.com/bardesss/haelan/issues/46)) ([3d1aac9](https://github.com/bardesss/haelan/commit/3d1aac94f4d8a6b4105523d03e9905f5374b0772))
* the M2e follow ups, plus a shutdown that actually stops ([#56](https://github.com/bardesss/haelan/issues/56)) ([570c698](https://github.com/bardesss/haelan/commit/570c698ca3454262aa6a003509e143a8dc61bb9b))
* the seeded demo directory is gitignored, and its password is typeable ([#128](https://github.com/bardesss/haelan/issues/128)) ([9f40a5a](https://github.com/bardesss/haelan/commit/9f40a5aaa2984aa9062651a1681fb447baa2a0a3))
* three defects found walking the setup flow end to end ([#25](https://github.com/bardesss/haelan/issues/25)) ([926b616](https://github.com/bardesss/haelan/commit/926b6163481c8448f5b32c5ab8a54ee7d29c54f1))
* **tokens:** close the accessibility gaps the token suite could not see ([#30](https://github.com/bardesss/haelan/issues/30)) ([9ad9cd7](https://github.com/bardesss/haelan/commit/9ad9cd74c207d6d7b1aa2c4d75234b15c7db9fc2))
* **tokens:** renumber primitives by lightness, add sequential scale, widen contrast cover ([a1fe658](https://github.com/bardesss/haelan/commit/a1fe65848cfae3cd92a14195549f5fa3d33e7418))
* **tokens:** resolve --text- prefix collision between colours and type scale ([d6e0346](https://github.com/bardesss/haelan/commit/d6e0346f960fda092687965215f01d094274c527))
* update Node engine to &gt;=22.6 and add pnpm configuration ([93d418b](https://github.com/bardesss/haelan/commit/93d418bcbddc804062313a936e923d53a2010863))
* **web,tokens:** separate delta direction from tone, distinguish no-data from grid ([2e139cd](https://github.com/bardesss/haelan/commit/2e139cd2be17dd1c57b4af13a52781e4135d4d5f))
* **web:** anchor excluded HR markers at actual mean, guard tooltip nulls ([9c0de62](https://github.com/bardesss/haelan/commit/9c0de6212175f710900125828e16b9ca5c4817f4))
* **web:** extract night-mark decision to a testable pure function ([91d71a0](https://github.com/bardesss/haelan/commit/91d71a0de013126865058424ab8cda3bb6ac1717))
* **web:** make flush() wait on isFetching, not a wall clock budget ([#70](https://github.com/bardesss/haelan/issues/70)) ([e9cfa64](https://github.com/bardesss/haelan/commit/e9cfa64e437bf4ce44815e87a0919c9e64a7ac89))
* **web:** one author for token names, shared chart base, accessible charts ([0b90358](https://github.com/bardesss/haelan/commit/0b903583c5550e35fff5fd87f0148768023fef35))
* **web:** render naps within the schedule axis, use chartVar for stage swatches, memoise heatmap layout ([7459bd3](https://github.com/bardesss/haelan/commit/7459bd31215da0c8b46a7b2b8f7241d26a538703))
* **web:** restrict visualMap to the heatmap series, add a page smoke test ([a5db9dd](https://github.com/bardesss/haelan/commit/a5db9dda7012c564e7d02fab28037e6e26db3a50))
* **web:** the collapsed rail names its icons, and the stepper names the period instead of spelling its bounds ([#84](https://github.com/bardesss/haelan/issues/84)) ([cef9629](https://github.com/bardesss/haelan/commit/cef96293960a7d1c87290471b57fc710eba42049))


### Performance Improvements

* **core:** one date formatter per timezone, not one per probe ([#110](https://github.com/bardesss/haelan/issues/110)) ([40b6321](https://github.com/bardesss/haelan/commit/40b632196bff912ba86a7a6be604ee2874d61783))
* **sync:** sprint the recent window, and cap the types that cost the most ([#26](https://github.com/bardesss/haelan/issues/26)) ([55a0352](https://github.com/bardesss/haelan/commit/55a03520a38b883abd59c72a101f63f28450ab4a))

## [1.2.0](https://github.com/bardesss/haelan/compare/v1.1.1...v1.2.0) (2026-09-11)


### Features

* a console tool for the password reset this app has never had ([#131](https://github.com/bardesss/haelan/issues/131)) ([21cdf17](https://github.com/bardesss/haelan/commit/21cdf17e26abdd9bb16d8119751c8e426e6e0005))
* **core:** a browser safe metrics subpath, so pages stop copying the catalogue ([#69](https://github.com/bardesss/haelan/issues/69)) ([24cf29d](https://github.com/bardesss/haelan/commit/24cf29de264b0734ab92843dad7c9cd51693fd19))
* **core:** M1a store, schema, credentials and raw archive ([#12](https://github.com/bardesss/haelan/issues/12)) ([5995f8e](https://github.com/bardesss/haelan/commit/5995f8e7f862c36c6d3c4cdc002b462513917500))
* **core:** M1b API client, catalogue and field mapping ([#14](https://github.com/bardesss/haelan/issues/14)) ([d9f1088](https://github.com/bardesss/haelan/commit/d9f10882d2513db8b4be5cbed04a640d18f611fb))
* **core:** M1c sync engine, day aligned windows and per row sources ([#19](https://github.com/bardesss/haelan/issues/19)) ([885551a](https://github.com/bardesss/haelan/commit/885551a47f34c416572d2d0f03222bcaf5098f56))
* **core:** M2a metric catalogue, daily rollups and the derive queue ([#38](https://github.com/bardesss/haelan/issues/38)) ([21e4801](https://github.com/bardesss/haelan/commit/21e480155b5a25e1e9c743568a815cca269f83bd))
* **core:** M2b source priority, merged daily rows and overrides at derivation ([#45](https://github.com/bardesss/haelan/issues/45)) ([9c5c4fb](https://github.com/bardesss/haelan/commit/9c5c4fbed6aac840b2ee60e6b8b5f2ada1d38e7e))
* **core:** M2c sleep derivation, night assembly and nap detection ([#50](https://github.com/bardesss/haelan/issues/50)) ([182a726](https://github.com/bardesss/haelan/commit/182a726b7e66310084db6b2a6e40e2ff1dd544dd))
* **core:** M2d baselines, insight suppression and the person bound query layer ([#51](https://github.com/bardesss/haelan/issues/51)) ([9be53d1](https://github.com/bardesss/haelan/commit/9be53d1ece4b64784e5eaf6c298ab473925fae88))
* **core:** M2e rebuild from tier 1 with re-resolved source identity ([#55](https://github.com/bardesss/haelan/issues/55)) ([d746833](https://github.com/bardesss/haelan/commit/d7468339f1d4f87505b6a50d81f28f316b948c18))
* M1d wizard, accounts and the setup flow ([#21](https://github.com/bardesss/haelan/issues/21)) ([9254125](https://github.com/bardesss/haelan/commit/92541255a45a1fa510742e3365f78ce4699ee57b))
* **probe:** M0 auth probe, answers scope, field paths and volume ([#11](https://github.com/bardesss/haelan/issues/11)) ([3f17ebc](https://github.com/bardesss/haelan/commit/3f17ebcd9ee35e8c447d6beffaa02e7ed6b35045))
* **server:** M3b-2 HTTP surface, ten person bound reads behind one guard ([#67](https://github.com/bardesss/haelan/issues/67)) ([15c8a8b](https://github.com/bardesss/haelan/commit/15c8a8bf40d92b572d34eee4d0f8473e868e99ce))
* **tokens:** chart tokens with enforced colour blindness and contrast checks ([1f6f468](https://github.com/bardesss/haelan/commit/1f6f4688908c666a0c1a6e156d1ed6e6c010b1d3))
* **tokens:** colour conversion, cvd simulation and contrast ([7bcc2bb](https://github.com/bardesss/haelan/commit/7bcc2bb8b665b3eefd352e3b4bc676f3c9b599f9))
* **tokens:** emit css custom properties for both themes ([36c031c](https://github.com/bardesss/haelan/commit/36c031c41a218be1abdc90190df846715a13dac9))
* **tokens:** primitive and semantic layers for both themes ([800cfc5](https://github.com/bardesss/haelan/commit/800cfc58a5147f35e51e7e0db1bef1dc0be9c5b4))
* **tokens:** raise the type scale floor to 12px ([b0426ac](https://github.com/bardesss/haelan/commit/b0426ac734771b3fac5711b92ef682c955ea4fd1))
* **web:** app shell built from semantic tokens only ([268aa9c](https://github.com/bardesss/haelan/commit/268aa9caa36a37b79e3e2160c41bf19460cf6706))
* **web:** dashboard and sleep reference pages with styling spec ([3e2dd33](https://github.com/bardesss/haelan/commit/3e2dd337201aca16d2b9afc190b6c8850d2aa4ed))
* **web:** deterministic fixtures, sparkline and heart rate range chart ([77d9a8f](https://github.com/bardesss/haelan/commit/77d9a8f34cd75e803f0cb9314ec3acac1034488f))
* **web:** hypnogram, sleep schedule and activity heatmap ([d1dd9a4](https://github.com/bardesss/haelan/commit/d1dd9a4deb60c01d444fd6dcfbda1f515e005796))
* **web:** M3a web foundations, so the reader can get in and the pages have something to stand on ([#64](https://github.com/bardesss/haelan/issues/64)) ([bef38a4](https://github.com/bardesss/haelan/commit/bef38a437513a008cad68899d9e7d65e972924e5))
* **web:** M3d-1 page spine, and the Dashboard reading real data ([#68](https://github.com/bardesss/haelan/issues/68)) ([ff00bed](https://github.com/bardesss/haelan/commit/ff00bed6eb06c6c1d81bf94a5191c1f605f7bca6))
* **web:** M3d-2 Activity, Sleep and Recovery, on one card that cannot lie ([#71](https://github.com/bardesss/haelan/issues/71)) ([bb0eca4](https://github.com/bardesss/haelan/commit/bb0eca4b3409a4c79bfffffcd77ff1569a651a1c))
* **web:** real nav icons, no underline, larger type scale ([ee5eb05](https://github.com/bardesss/haelan/commit/ee5eb05fb3b7e5a1cf95858f7ca72ea406a7242c))
* **web:** rebrand to haelan and finish the app shell ([#10](https://github.com/bardesss/haelan/issues/10)) ([892e291](https://github.com/bardesss/haelan/commit/892e29171da50b9e5157749f2873a05febdc052b))
* **web:** resolve chart colours from tokens at render time ([f975be7](https://github.com/bardesss/haelan/commit/f975be714b5a27a7be3487c88ffba296dd61fbcf))


### Bug Fixes

* close the M2 audit findings before M3 begins ([#62](https://github.com/bardesss/haelan/issues/62)) ([2ad42d4](https://github.com/bardesss/haelan/commit/2ad42d44d09ea61899c14711bf8034cc42aa3e94))
* **core:** reclaim the write-ahead log a rebuild leaves behind ([#102](https://github.com/bardesss/haelan/issues/102)) ([3ba2dc2](https://github.com/bardesss/haelan/commit/3ba2dc255485ec93943ba835ac70a9fa4ddda701))
* **core:** refuse a date the calendar does not have, in all three methods ([#52](https://github.com/bardesss/haelan/issues/52)) ([d390a69](https://github.com/bardesss/haelan/commit/d390a69d43c738309f578df069a575cd0b7383ea))
* **core:** replay archived payloads in the order they were fetched ([#58](https://github.com/bardesss/haelan/issues/58)) ([360e809](https://github.com/bardesss/haelan/commit/360e809f9d123f9f618c0ab967d5c6674b00ebb9))
* make pnpm start mean what the documentation says ([#24](https://github.com/bardesss/haelan/issues/24)) ([3efcf49](https://github.com/bardesss/haelan/commit/3efcf4985beb40f9354582379aed47f41020cd9a))
* raise the Node floor to 22.13, which pnpm 11 requires ([64aea91](https://github.com/bardesss/haelan/commit/64aea91b8acaf8b534a77d2c3c61a9d5f753c6f9))
* run the server on stock Node, and prove it at boot ([#23](https://github.com/bardesss/haelan/issues/23)) ([5660c6f](https://github.com/bardesss/haelan/commit/5660c6fa48d72ea0bd15b401dbd92a5f53804d94))
* **server:** close four setup routes the README already called protected ([#36](https://github.com/bardesss/haelan/issues/36)) ([a6798c7](https://github.com/bardesss/haelan/commit/a6798c7cb62c831ebbc29f6d3f0caf007d143bd8))
* **server:** scope sync status and its event stream to the caller's person ([#66](https://github.com/bardesss/haelan/issues/66)) ([da9e49a](https://github.com/bardesss/haelan/commit/da9e49a0acab0d943c05484a9137d37d89e76707))
* set allowBuilds.esbuild to true for pnpm 11.22 compatibility ([246a4ec](https://github.com/bardesss/haelan/commit/246a4ec580cc79bae5f70623e44d5a56415aa57c))
* **sync:** raise the intraday cap to a year, and make it self-healing ([#28](https://github.com/bardesss/haelan/issues/28)) ([5aa5055](https://github.com/bardesss/haelan/commit/5aa5055d3c5324699197856f1abe5bdad393c764))
* **sync:** repair gaps after downtime, and stop three silent failures ([#31](https://github.com/bardesss/haelan/issues/31)) ([482bfe4](https://github.com/bardesss/haelan/commit/482bfe4b0b81f279c40a14f0288dd62358b3d8c8))
* **sync:** stop the cursor at a response body we cannot read ([#46](https://github.com/bardesss/haelan/issues/46)) ([3d1aac9](https://github.com/bardesss/haelan/commit/3d1aac94f4d8a6b4105523d03e9905f5374b0772))
* the M2e follow ups, plus a shutdown that actually stops ([#56](https://github.com/bardesss/haelan/issues/56)) ([570c698](https://github.com/bardesss/haelan/commit/570c698ca3454262aa6a003509e143a8dc61bb9b))
* the seeded demo directory is gitignored, and its password is typeable ([#128](https://github.com/bardesss/haelan/issues/128)) ([9f40a5a](https://github.com/bardesss/haelan/commit/9f40a5aaa2984aa9062651a1681fb447baa2a0a3))
* three defects found walking the setup flow end to end ([#25](https://github.com/bardesss/haelan/issues/25)) ([926b616](https://github.com/bardesss/haelan/commit/926b6163481c8448f5b32c5ab8a54ee7d29c54f1))
* **tokens:** close the accessibility gaps the token suite could not see ([#30](https://github.com/bardesss/haelan/issues/30)) ([9ad9cd7](https://github.com/bardesss/haelan/commit/9ad9cd74c207d6d7b1aa2c4d75234b15c7db9fc2))
* **tokens:** renumber primitives by lightness, add sequential scale, widen contrast cover ([a1fe658](https://github.com/bardesss/haelan/commit/a1fe65848cfae3cd92a14195549f5fa3d33e7418))
* **tokens:** resolve --text- prefix collision between colours and type scale ([d6e0346](https://github.com/bardesss/haelan/commit/d6e0346f960fda092687965215f01d094274c527))
* update Node engine to &gt;=22.6 and add pnpm configuration ([93d418b](https://github.com/bardesss/haelan/commit/93d418bcbddc804062313a936e923d53a2010863))
* **web,tokens:** separate delta direction from tone, distinguish no-data from grid ([2e139cd](https://github.com/bardesss/haelan/commit/2e139cd2be17dd1c57b4af13a52781e4135d4d5f))
* **web:** anchor excluded HR markers at actual mean, guard tooltip nulls ([9c0de62](https://github.com/bardesss/haelan/commit/9c0de6212175f710900125828e16b9ca5c4817f4))
* **web:** extract night-mark decision to a testable pure function ([91d71a0](https://github.com/bardesss/haelan/commit/91d71a0de013126865058424ab8cda3bb6ac1717))
* **web:** make flush() wait on isFetching, not a wall clock budget ([#70](https://github.com/bardesss/haelan/issues/70)) ([e9cfa64](https://github.com/bardesss/haelan/commit/e9cfa64e437bf4ce44815e87a0919c9e64a7ac89))
* **web:** one author for token names, shared chart base, accessible charts ([0b90358](https://github.com/bardesss/haelan/commit/0b903583c5550e35fff5fd87f0148768023fef35))
* **web:** render naps within the schedule axis, use chartVar for stage swatches, memoise heatmap layout ([7459bd3](https://github.com/bardesss/haelan/commit/7459bd31215da0c8b46a7b2b8f7241d26a538703))
* **web:** restrict visualMap to the heatmap series, add a page smoke test ([a5db9dd](https://github.com/bardesss/haelan/commit/a5db9dda7012c564e7d02fab28037e6e26db3a50))
* **web:** the collapsed rail names its icons, and the stepper names the period instead of spelling its bounds ([#84](https://github.com/bardesss/haelan/issues/84)) ([cef9629](https://github.com/bardesss/haelan/commit/cef96293960a7d1c87290471b57fc710eba42049))


### Performance Improvements

* **core:** one date formatter per timezone, not one per probe ([#110](https://github.com/bardesss/haelan/issues/110)) ([40b6321](https://github.com/bardesss/haelan/commit/40b632196bff912ba86a7a6be604ee2874d61783))
* **sync:** sprint the recent window, and cap the types that cost the most ([#26](https://github.com/bardesss/haelan/issues/26)) ([55a0352](https://github.com/bardesss/haelan/commit/55a03520a38b883abd59c72a101f63f28450ab4a))

## [1.1.1](https://github.com/bardesss/haelan/compare/v1.1.0...v1.1.1) (2026-09-11)


### Bug Fixes

* the seeded demo directory is gitignored, and its password is typeable ([#128](https://github.com/bardesss/haelan/issues/128)) ([9f40a5a](https://github.com/bardesss/haelan/commit/9f40a5aaa2984aa9062651a1681fb447baa2a0a3))

## [1.1.0] - 2026-09-11

### Added

- A supported way to change the instance's address after setup, under Settings for an admin. Until
  now the address was written once by the setup wizard and could not be changed again, which is
  exactly the wrong time to find that out: moving an instance to a new hostname is what a household
  does after it is running, not before. The panel shows the redirect URI the new address produces
  and says to register it in the Google Cloud console before saving, because a stale address does
  not interrupt syncing and so gives no sign anything is wrong until the next consent, which is
  adding a household member or reconnecting an account whose access was revoked.

### Fixed

- An instance address entered without a scheme is stored as the `https` it was validated as. Both
  the setup wizard and the new settings panel read a bare `homelab.example.com` as https and accept
  it, then stored it verbatim, which built a redirect URI with no scheme at all for Google to
  reject and printed that same broken string as the one to register. The address that gets stored
  is now the one that was validated.

## [1.0.0] - 2026-09-11

First release. A self-hosted dashboard and local mirror for your own health data, built on the
Google Health API v4, for one household running one instance.

### Added

- A complete local mirror of the account's Google Health history in one SQLite file: the
  compressed raw archive, everything derived from it, and every note, event and override,
  surviving Google's retention windows and kept at minute-level resolution for intraday samples
  that the API itself does not retain.
- Eight dashboard pages: Dashboard, Activity, Sleep, Recovery, Health, Weight, Nutrition and
  Notes. Sleep is derived with stage durations, nap detection and efficiency computed from our
  own segments rather than passed through from the source; Activity carries a heatmap, a workout
  list and an intraday chart; Health covers resting heart rate, HRV and SpO2 with its confidence
  interval; Weight tracks a trend; Nutrition explains, rather than fakes, that the household has
  never logged food and the API's `Food` type carries no timestamp to file a meal under. English
  and Dutch throughout.
- Personal baselines: a reading is shown against the person's own rolling 60 day baseline, and a
  baseline built from too few days is flagged as thin rather than presented as settled.
- Period-over-period insight cards that withhold themselves, each with its own stated reason,
  when the data behind them is too thin to say anything.
- Daily notes and typed events (illness, travel, alcohol, medication, injury, and any other kind
  a person names), so a change in a metric can be checked against what else was going on that day.
- Corrections applied at derivation time rather than by rewriting history: an override excludes a
  bad reading (a glitching strap reporting 210 bpm) from what gets derived, and the raw archived
  payload is never modified, so removing the override restores the original value exactly.
- Household multi-user support: an admin invites a member, the member chooses their own password,
  and each person connects their own Google account and picks which data types get fetched for
  them, seeing only their own data.
- A guided setup wizard that walks through creating a Google Cloud project and OAuth client,
  prints the exact values to paste, and asks which data types to fetch and how far back to
  backfill.
- A daily backup: a compacted copy of the database, integrity-checked and row-counted before it
  is called a backup, with a configurable number kept.
- An automatic upgrade path: a schema migration that changes how data is derived rebuilds the
  affected person's rows from the raw archive rather than leaving old and new derivations side by
  side, and a boot-time reclaim hands freed database pages back to the filesystem once enough of
  them accumulate.
- A demo data seed (`scripts/seed-demo.mjs`) that writes a year of generated history into an
  empty data directory and leaves the setup wizard already finished, for trying the dashboard
  without a Google account.
- A Docker image built for both `linux/amd64` and `linux/arm64`, booted on both architectures
  before every publish, deployable with an eight-line `compose.yaml` that needs no editing.

### Security

- Stored Google credentials are encrypted at rest under a key kept outside the database and
  deliberately excluded from backups, so a backup copied off the machine never carries the
  credentials needed to decrypt itself.
