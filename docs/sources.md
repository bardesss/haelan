# Google Health and Health Connect compared

haelan can read your health data from two places: the Google Health API, which the server asks, and
Health Connect, which the Android app reads on your phone. You can use either one, or both.
[The README](../README.md#install) compares what each needs and how far back it goes. This page lists
what each can bring in.

"Yes" means haelan reads that kind of data from that source. Whether there is anything to read depends
on your watch, your scale and your other apps, and for Health Connect on the permissions you gave.

## Sleep and recovery

| | Google Health API | Health Connect (Android app) |
|---|---|---|
| Sleep and its stages | Yes | Yes |
| Heart rate | Yes | Yes |
| Resting heart rate | Yes | Yes |
| HRV | Readings and a daily figure | Readings; haelan averages them per day |
| Blood oxygen | Readings and a daily figure | Readings; haelan averages them per day |
| Breathing rate | The night and the day | The night |
| Skin temperature during sleep | Yes | No |

## Activity

| | Google Health API | Health Connect (Android app) |
|---|---|---|
| Steps, distance and elevation gain | Yes | Yes |
| Active energy | Yes | Yes |
| Energy at rest | Yes | Yes |
| Total calories burned | Yes | No |
| Floors | Yes | No |
| Active minutes (light, moderate, vigorous) | Yes | No |
| Active zone minutes | Yes | No |
| Time in each heart rate zone | Yes | No; haelan estimates it for workouts |
| Sedentary time | Yes | No |
| VO2 max | Yes, also a daily figure and one from running | Yes |

haelan makes that estimate from the heart rate during a workout, and needs your birthday and a resting
heart rate for it. The day's cardio load then rests on the same estimate.

Body age counts active minutes as one of its five factors. With Health Connect alone that factor is
missing and adds no years.

## Workouts

| | Google Health API | Health Connect (Android app) |
|---|---|---|
| Type, start and end | Yes | Yes |
| The workout's own figures, such as distance and average heart rate | Yes | No; haelan works them out from the phone's readings |
| Swim strokes | Yes | No |
| Route | No, only that there was one | Yes, when you allow it |

Sets, reps and kg come from neither. A [connected app](connect.md) can send those.

## Body and health

| | Google Health API | Health Connect (Android app) |
|---|---|---|
| Weight, height and body fat | Yes | Yes |
| Lean mass, bone mass and body water | No | Yes |
| Body temperature | Yes | Yes |
| Blood glucose | Yes | Yes |
| ECG results | Yes | No |
| Irregular rhythm alerts | Yes | No |

## Food and drink

| | Google Health API | Health Connect (Android app) |
|---|---|---|
| Food | Yes | Yes |
| Drinks | Yes | Yes |

## Using both

A day or a workout that arrives from both is not counted twice. The order under
**Settings -> Sources** decides which one counts; [Sources](pages.md#sources) explains how.
[The Android app](android.md) says more about syncing from the phone.
