package com.haelan.android.ui.format

import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Locale

/** The texts apps/web/test/figure-text.test.ts expects of the website, case for case. */
class FigureTextTest {

    private fun en(metric: String, value: Double, unit: String, precision: Int = 0) = figureText(metric, value, unit, precision, ENGLISH, Locale.ENGLISH).toString()
    private fun nl(metric: String, value: Double, unit: String, precision: Int = 0) = figureText(metric, value, unit, precision, DUTCH, DUTCH_LOCALE).toString()

    /** [expected] with a plain space where the text has a no-break one. */
    private fun same(expected: String, text: String) = assertEquals(expected.replace(' ', '\u00a0'), text)

    @Test
    fun `minutes are a duration, a short span is minutes`() {
        same("7h 07m", en("sleep_asleep_minutes", 427.0, "minutes"))
        same("6u 36m", nl("sleep_asleep_minutes", 396.0, "minutes"))
        same("0h 25m", en("sleep_awake_minutes", 25.0, "minutes"))
        same("43 min", en("active_minutes", 43.0, "minutes"))
        for (metric in listOf(
            "active_minutes", "active_zone_minutes", "sleep_latency_minutes", "sleep_after_wake_minutes", "sleep_bedtime_variability",
            "sleep_first_deep_minutes", "hardZoneMinutes", "activeZoneMinutes",
        )) same("69 min", nl(metric, 69.0, "minutes"))
    }

    @Test
    fun `a clock time wraps into one day`() = same("23:20", en("sleep_bedtime_minutes", -40.0, "minutes_from_local_midnight"))

    @Test
    fun `plain units stand behind the number`() {
        same("94 %", en("sleep_efficiency", 94.0, "percent"))
        same("58 bpm", en("daily_resting_heart_rate", 58.0, "bpm"))
        same("45 ms", en("daily_hrv", 45.0, "milliseconds"))
        same("14.5 breaths/min", en("respiratory_rate", 14.5, "breaths_per_minute", 1))
        same("14,5 ademh./min", nl("respiratory_rate", 14.5, "breaths_per_minute", 1))
        same("0.6 °C", en("skin_temperature", 0.6, "celsius", 1))
        same("95 mg/dL", en("blood_glucose", 95.0, "mg_dl"))
        same("412 kcal", nl("energy", 412.0, "kcal"))
        same("172 /min", nl("cadence", 172.0, "steps_per_minute"))
        same("8,2 %", nl("verticalRatio", 8.2, "ratio", 1))
    }

    @Test
    fun `counts and scores are the number alone`() {
        same("10,320", en("steps", 10320.0, "count"))
        same("10.320", nl("steps", 10320.0, "count"))
        same("75", en("recovery_index", 75.0, "score"))
        same("86", nl("load", 86.0, "trimp"))
        same("52", nl("vo2_max", 52.0, "ml_per_kg_min"))
    }

    @Test
    fun `an average of vitals has a decimal only where it says something`() {
        same("3", en("vitals_outside", 3.0, "count", 1))
        same("3", en("vitals_outside", 2.96, "count", 1))
        same("1,3", nl("vitals_outside", 1.3, "count", 1))
        same("3.0", en("floors", 3.0, "count", 1))
    }

    @Test
    fun `paces and times read as a stopwatch`() {
        same("5:24 /km", nl("pace", 324.0, "seconds_per_km"))
        assertEquals("2:05\u00a0/100\u202fm", en("swimPace", 125.0, "seconds_per_100m"))
        same("28:04", en("movingTime", 1684.0, "seconds"))
        same("1:05:04", nl("elapsed", 3904.0, "seconds"))
        same("1:00:00", en("elapsed", 3599.6, "seconds"))
    }

    @Test
    fun `a speed is in kilometres an hour`() {
        same("12.3 km/h", en("speed", 3.4166666, "meters_per_second", 2))
        same("12,3 km/u", nl("speed", 3.4166666, "meters_per_second", 2))
    }

    @Test
    fun `metres turn to kilometres, but not a climb's or a swim's`() {
        same("420 m", en("distance", 420.0, "meters"))
        same("5,20 km", nl("distance", 5200.0, "meters"))
        same("1.00 km", en("distance", 1000.0, "meters"))
        same("1,250 m", en("elevationGain", 1250.0, "meters"))
        same("1,250 m", en("climb", 1250.0, "meters"))
        same("1.500 m", nl("swimDistance", 1500.0, "meters"))
    }

    @Test
    fun `a stored millimetre distance`() {
        same("6.1 km", en("distance", 6_140_000.0, "millimeters"))
        same("41,8 km", nl("distance", 41_800_000.0, "millimeters"))
        same("183 km", en("distance", 183_400_000.0, "millimeters"))
        same("2.084 km", nl("distance", 2_084_000_000.0, "millimeters"))
        same("420 m", en("altitude_gain", 420_400.0, "millimeters"))
        same("1,780,000", en("height", 1_780_000.0, "millimeters"))
    }

    @Test
    fun `running form is read in the unit a watch shows`() {
        same("248 ms", en("groundContact", 0.248, "seconds", 3))
        same("8,9 cm", nl("verticalOscillation", 0.089, "meters", 3))
    }

    @Test
    fun `what is eaten and drunk`() {
        same("83 g", en("protein", 83.0, "grams"))
        same("6,8 g", nl("salt", 6.8, "grams", 1))
        same("1.180 mg", nl("caffeine_intake", 1180.0, "milligrams"))
        same("12.4 µg", en("vitamin_d", 12.4, "micrograms", 1))
        same("1.8 L", en("hydration", 1800.0, "milliliters"))
        same("0,0 L", nl("hydration", 0.0, "milliliters"))
    }

    // The Weight page's own rule, apps/web/src/format.ts's kg.
    @Test
    fun `a weight is in kilograms with one decimal`() {
        same("80.9 kg", en("weight", 80_900.0, "grams", 1))
        same("80,9 kg", nl("weight", 80_900.0, "grams", 1))
        for (metric in listOf("lean_mass", "bone_mass", "body_water")) same("61.3 kg", en(metric, 61_349.0, "grams", 1))
        same("28,4 %", nl("body_fat", 28.4, "percent", 1))
    }

    @Test
    fun `the unit is apart from the number, and a duration has none`() {
        assertEquals(FigureText("84", "bpm"), figureText("heart_rate", 84.0, "bpm", 0, ENGLISH, Locale.ENGLISH))
        assertEquals(FigureText("7h\u00a007m", ""), figureText("sleep_asleep_minutes", 427.0, "minutes", 0, ENGLISH, Locale.ENGLISH))
    }
}
