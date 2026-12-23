# Changelog

## [2.0.0](https://github.com/bardesss/haelan/compare/android-v0.12.1...android-v2.0.0) (2026-12-23)


### Features

* a household can run haelan without a Google Cloud project ([#305](https://github.com/bardesss/haelan/issues/305)) ([0b5a806](https://github.com/bardesss/haelan/commit/0b5a806c5d9cef144f00b1a794dee26d845560be))
* **android:** deletions and backdated entries reach the instance ([#470](https://github.com/bardesss/haelan/issues/470)) ([f69f1cd](https://github.com/bardesss/haelan/commit/f69f1cdad7ea90a7976edfd1416436b9991c4fef))
* **android:** sync every two hours, and when the screen comes back ([#318](https://github.com/bardesss/haelan/issues/318)) ([f2a894a](https://github.com/bardesss/haelan/commit/f2a894a67ead8d7c7672b08ce2f2702fee9da287))
* **android:** the app that wrote a record is part of its source ([#467](https://github.com/bardesss/haelan/issues/467)) ([70ec812](https://github.com/bardesss/haelan/commit/70ec812b88d967eb0c6660c20c06df996e6b7230))
* **android:** the glance on the phone (M9d) ([#391](https://github.com/bardesss/haelan/issues/391)) ([8fc025b](https://github.com/bardesss/haelan/commit/8fc025b7d28dde998de186723d5fe3e901c594a6))
* draw a workout's GPS route, read from Health Connect ([#328](https://github.com/bardesss/haelan/issues/328)) ([b90166b](https://github.com/bardesss/haelan/commit/b90166bf912b78d00f5e0f4823822e4c15215a10))
* fill a phone-only workout from its readings, and a Health API sync button ([#426](https://github.com/bardesss/haelan/issues/426)) ([11fb6f0](https://github.com/bardesss/haelan/commit/11fb6f041994dab4f0e71429f4a09964742384f5))
* records and workout figures per sport ([#424](https://github.com/bardesss/haelan/issues/424)) ([6b5e15d](https://github.com/bardesss/haelan/commit/6b5e15d34a94931b291ceb413e4e83d9ac5bc0b5))
* say when a route exists and Health Connect would not release it ([#332](https://github.com/bardesss/haelan/issues/332)) ([4585911](https://github.com/bardesss/haelan/commit/45859114b5ad4f55e7c78a91a9a5c9ccb3297ace))
* the Android companion app, for a household without a Google Cloud project ([#304](https://github.com/bardesss/haelan/issues/304)) ([e171b52](https://github.com/bardesss/haelan/commit/e171b5296f0e1f6ec5d8ae0635d7b6eac10e2d45))
* the night page, every figure against its usual range ([#401](https://github.com/bardesss/haelan/issues/401)) ([6a1bf08](https://github.com/bardesss/haelan/commit/6a1bf08cb719f6bc5eb51b75e0b4ebeacbeccd45))
* the recovery index reads HRV on ln and is fitted to Google's score ([#433](https://github.com/bardesss/haelan/issues/433)) ([42b1a23](https://github.com/bardesss/haelan/commit/42b1a23546e015c8d38eabdea5fa6399cf29871c))
* today follows the phone's time zone ([#394](https://github.com/bardesss/haelan/issues/394)) ([e8d11e8](https://github.com/bardesss/haelan/commit/e8d11e847749341272da6c965be3cfd0e5a7ab64))


### Bug Fixes

* adding a chip works, and five positive default chips ([#397](https://github.com/bardesss/haelan/issues/397)) ([8fae743](https://github.com/bardesss/haelan/commit/8fae743ca83ba18cd9a1a6f09545f19a80f22a76))
* **android:** a type that failed says why, on the row ([#314](https://github.com/bardesss/haelan/issues/314)) ([5a48306](https://github.com/bardesss/haelan/commit/5a483064fe65018bcfb6ea381b6cbf0447a6236b))
* **android:** companion sync survives restores, bad clocks and flaky servers ([#464](https://github.com/bardesss/haelan/issues/464)) ([a7e0bfb](https://github.com/bardesss/haelan/commit/a7e0bfbe54c0c922016f378ca720e3aeccf0b7ed))
* **android:** one writer for the status line, so the reason survives ([#316](https://github.com/bardesss/haelan/issues/316)) ([99321af](https://github.com/bardesss/haelan/commit/99321af41b38d5a1b2d5de255beafaa7099c4f83))
* **android:** raise Guava past a security alert ([#544](https://github.com/bardesss/haelan/issues/544)) ([136be89](https://github.com/bardesss/haelan/commit/136be892780b25e2d2ee347068bae8a39d19bdb4))
* **android:** replace the deprecated encrypted storage ([#553](https://github.com/bardesss/haelan/issues/553)) ([04e514d](https://github.com/bardesss/haelan/commit/04e514d54543a090df6dd5e891adea95df969306))
* **android:** stop requesting the route permission, and release withheld routes one workout at a time ([#357](https://github.com/bardesss/haelan/issues/357)) ([fc47d62](https://github.com/bardesss/haelan/commit/fc47d62f6b081f0ca6945a45fb4855de1c16ddd2))
* **android:** system bar insets, a header, and Obtainium's own badge ([#307](https://github.com/bardesss/haelan/issues/307)) ([9ec38f4](https://github.com/bardesss/haelan/commit/9ec38f43ae42910956509e97e5c618fc14d9c07e))
* **android:** use the current bottom sheet state call ([#550](https://github.com/bardesss/haelan/issues/550)) ([2336efd](https://github.com/bardesss/haelan/commit/2336efdcf057a86e6db6e025a59f783ec60932a9))
* durations read "6u 36m" in Dutch ([#408](https://github.com/bardesss/haelan/issues/408)) ([38cca82](https://github.com/bardesss/haelan/commit/38cca82afa18351039425470776ae519050c0acf))
* keep stage times right on the night the clocks change ([#554](https://github.com/bardesss/haelan/issues/554)) ([ddb9818](https://github.com/bardesss/haelan/commit/ddb9818935bf3bbfae620be58ffe1ac2947db14f))
* review leftovers (setup messages, glance rollover, sync and companion follow-ups) ([#471](https://github.com/bardesss/haelan/issues/471)) ([3669066](https://github.com/bardesss/haelan/commit/3669066b81a46992dd3cea4994bbd0c8f18c2811))

## [0.12.1](https://github.com/bardesss/haelan/compare/android-v0.12.0...android-v0.12.1) (2026-12-23)


### Bug Fixes

* **android:** raise Guava past a security alert ([#544](https://github.com/bardesss/haelan/issues/544)) ([136be89](https://github.com/bardesss/haelan/commit/136be892780b25e2d2ee347068bae8a39d19bdb4))
* **android:** replace the deprecated encrypted storage ([#553](https://github.com/bardesss/haelan/issues/553)) ([04e514d](https://github.com/bardesss/haelan/commit/04e514d54543a090df6dd5e891adea95df969306))
* **android:** use the current bottom sheet state call ([#550](https://github.com/bardesss/haelan/issues/550)) ([2336efd](https://github.com/bardesss/haelan/commit/2336efdcf057a86e6db6e025a59f783ec60932a9))
* keep stage times right on the night the clocks change ([#554](https://github.com/bardesss/haelan/issues/554)) ([ddb9818](https://github.com/bardesss/haelan/commit/ddb9818935bf3bbfae620be58ffe1ac2947db14f))

## [0.12.0](https://github.com/bardesss/haelan/compare/android-v0.11.0...android-v0.12.0) (2026-11-13)


### Features

* **android:** deletions and backdated entries reach the instance ([#470](https://github.com/bardesss/haelan/issues/470)) ([f69f1cd](https://github.com/bardesss/haelan/commit/f69f1cdad7ea90a7976edfd1416436b9991c4fef))
* **android:** the app that wrote a record is part of its source ([#467](https://github.com/bardesss/haelan/issues/467)) ([70ec812](https://github.com/bardesss/haelan/commit/70ec812b88d967eb0c6660c20c06df996e6b7230))


### Bug Fixes

* **android:** companion sync survives restores, bad clocks and flaky servers ([#464](https://github.com/bardesss/haelan/issues/464)) ([a7e0bfb](https://github.com/bardesss/haelan/commit/a7e0bfbe54c0c922016f378ca720e3aeccf0b7ed))
* review leftovers (setup messages, glance rollover, sync and companion follow-ups) ([#471](https://github.com/bardesss/haelan/issues/471)) ([3669066](https://github.com/bardesss/haelan/commit/3669066b81a46992dd3cea4994bbd0c8f18c2811))

## [0.11.0](https://github.com/bardesss/haelan/compare/android-v0.10.0...android-v0.11.0) (2026-10-08)


### Features

* the recovery index reads HRV on ln and is fitted to Google's score ([#433](https://github.com/bardesss/haelan/issues/433)) ([739f86d](https://github.com/bardesss/haelan/commit/739f86da5b3616609e0a008406e068764c8b075a))

## [0.10.0](https://github.com/bardesss/haelan/compare/android-v0.9.0...android-v0.10.0) (2026-09-30)


### Features

* fill a phone-only workout from its readings, and a Health API sync button ([#426](https://github.com/bardesss/haelan/issues/426)) ([00ad894](https://github.com/bardesss/haelan/commit/00ad8941b4fe4a0e1a0bf15725797e7eb9778fbb))

## [0.9.0](https://github.com/bardesss/haelan/compare/android-v0.8.0...android-v0.9.0) (2026-09-30)


### Features

* records and workout figures per sport ([#424](https://github.com/bardesss/haelan/issues/424)) ([f8ce39c](https://github.com/bardesss/haelan/commit/f8ce39c2db206d076b6c9e2d6569b737b5e1e2d6))

## [0.8.0](https://github.com/bardesss/haelan/compare/android-v0.7.1...android-v0.8.0) (2026-09-29)


### Features

* the night page, every figure against its usual range ([#401](https://github.com/bardesss/haelan/issues/401)) ([ca4a245](https://github.com/bardesss/haelan/commit/ca4a245126fd34160b5d0aacab6fe6bdc6f2fb1d))


### Bug Fixes

* durations read "6u 36m" in Dutch ([#408](https://github.com/bardesss/haelan/issues/408)) ([bb005f2](https://github.com/bardesss/haelan/commit/bb005f224f3be891191007cf82e03f5a94e178d1))

## [0.7.1](https://github.com/bardesss/haelan/compare/android-v0.7.0...android-v0.7.1) (2026-09-28)


### Bug Fixes

* adding a chip works, and five positive default chips ([#397](https://github.com/bardesss/haelan/issues/397)) ([4f84035](https://github.com/bardesss/haelan/commit/4f84035d4e82c58be3cda82fbca27e9c2aac912d))

## [0.7.0](https://github.com/bardesss/haelan/compare/android-v0.6.0...android-v0.7.0) (2026-09-28)


### Features

* today follows the phone's time zone ([#394](https://github.com/bardesss/haelan/issues/394)) ([58170a1](https://github.com/bardesss/haelan/commit/58170a18bd4a8791d2c1f45c7533ffc931a38b5f))

## [0.6.0](https://github.com/bardesss/haelan/compare/android-v0.5.1...android-v0.6.0) (2026-09-28)


### Features

* **android:** the glance on the phone (M9d) ([09ed379](https://github.com/bardesss/haelan/commit/09ed379b28beb9e7970e21ea89d1721f0c029250))
* **web:** inside the Android app the page shows only its content ([09ed379](https://github.com/bardesss/haelan/commit/09ed379b28beb9e7970e21ea89d1721f0c029250))


### Bug Fixes

* **server:** an unparseable content type answers 415, not 500 ([09ed379](https://github.com/bardesss/haelan/commit/09ed379b28beb9e7970e21ea89d1721f0c029250))

## [0.5.1](https://github.com/bardesss/haelan/compare/android-v0.5.0...android-v0.5.1) (2026-09-24)


### Bug Fixes

* **android:** stop requesting the route permission, and release withheld routes one workout at a time ([#357](https://github.com/bardesss/haelan/issues/357)) ([0c299c1](https://github.com/bardesss/haelan/commit/0c299c1bc1330bb1ea4eb669a9b4eed1a4cafb22))

## [0.5.0](https://github.com/bardesss/haelan/compare/android-v0.4.0...android-v0.5.0) (2026-09-22)


### Features

* say when a route exists and Health Connect would not release it ([#332](https://github.com/bardesss/haelan/issues/332)) ([170af16](https://github.com/bardesss/haelan/commit/170af16011a983e7697a6a773f5afc2280697619))

## [0.4.0](https://github.com/bardesss/haelan/compare/android-v0.3.0...android-v0.4.0) (2026-09-21)


### Features

* draw a workout's GPS route, read from Health Connect ([#328](https://github.com/bardesss/haelan/issues/328)) ([8c37bba](https://github.com/bardesss/haelan/commit/8c37bba74fdd55699375729230bcf0070518a09f))

## [0.3.0](https://github.com/bardesss/haelan/compare/android-v0.2.2...android-v0.3.0) (2026-09-20)


### Features

* **android:** sync every two hours, and when the screen comes back ([#318](https://github.com/bardesss/haelan/issues/318)) ([b987217](https://github.com/bardesss/haelan/commit/b987217580f83672080f8ab7aeaf6febfce10864))


### Bug Fixes

* **android:** one writer for the status line, so the reason survives ([#316](https://github.com/bardesss/haelan/issues/316)) ([6d63461](https://github.com/bardesss/haelan/commit/6d63461a8cea679a603b0566999b78db764d6df5))

## [0.2.2](https://github.com/bardesss/haelan/compare/android-v0.2.1...android-v0.2.2) (2026-09-20)


### Bug Fixes

* **android:** a type that failed says why, on the row ([#314](https://github.com/bardesss/haelan/issues/314)) ([5805bc9](https://github.com/bardesss/haelan/commit/5805bc9abefc0be0faee50e3f4fd06ef37564391))
