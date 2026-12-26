package com.haelan.android.ui.format

import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import java.math.BigDecimal
import java.math.RoundingMode
import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor

// The website's figureText.ts (formatFigureValue), rule for rule: how a figure's stored value reads.
// Why each rule is there is written beside it over there.

private const val NBSP = "\u00a0"
private const val NARROW_NBSP = "\u202f"

/** A figure as it is printed. [unit] is apart because a tile prints it smaller, and empty for a duration or a clock time. */
data class FigureText(val number: String, val unit: String = "") {
    /** Both, never broken over two lines. */
    override fun toString(): String = if (unit.isEmpty()) number else "$number$NBSP$unit"
}

private val SHORT_SPANS = setOf(
    "active_minutes", "sleep_latency_minutes", "sleep_after_wake_minutes", "sleep_bedtime_variability",
    "sleep_first_deep_minutes", "hardZoneMinutes", "activeZoneMinutes", "active_zone_minutes",
)

/** Whether a figure in minutes reads "12 min" rather than "0h 12m". */
fun isShortSpan(metric: String): Boolean = metric in SHORT_SPANS

private class SmallUnit(val factor: Int, val precision: Int, val unit: String)

private val SMALL_UNITS = mapOf(
    "groundContact" to SmallUnit(1000, 0, "activity_units_ms"),
    "verticalOscillation" to SmallUnit(100, 1, "activity_units_cm"),
)

private val WHOLE_METRES = setOf("climb", "elevationGain", "swimDistance")

/** Stored in grams as food is, and read in kilograms: the Weight page's own rule (format.ts's kg). */
private val BODY_WEIGHTS = setOf("weight", "lean_mass", "bone_mass", "body_water")

/** Seconds as a stopwatch reads: "5:24", and "1:05:04" from an hour on. */
fun stopwatch(totalSeconds: Double): String {
    val total = Math.round(totalSeconds)
    val hours = total / 3600
    val minutes = total % 3600 / 60
    val seconds = (total % 60).toString().padStart(2, '0')
    return if (hours > 0) "$hours:${minutes.toString().padStart(2, '0')}:$seconds" else "$minutes:$seconds"
}

/**
 * [value] of the figure the server calls [metric], in the server's [unit] and [precision]. A figure
 * without a value has no text: it is left out of a page, never printed as a dash.
 */
fun figureText(metric: String, value: Double, unit: String, precision: Int, words: Strings, locale: Locale): FigureText {
    fun word(key: String) = words.get(key, emptyMap())
    fun number(of: Double = value, digits: Int = precision, unitKey: String? = null) =
        FigureText(GlanceFormat.number(of, locale, digits), unitKey?.let(::word).orEmpty())

    SMALL_UNITS[metric]?.let { return number(value * it.factor, it.precision, it.unit) }
    return when (unit) {
        "minutes" ->
            if (isShortSpan(metric)) number(digits = 0, unitKey = "activity_units_min")
            else FigureText(GlanceFormat.duration(value, locale).replace(" ", NBSP))
        "minutes_from_local_midnight" -> FigureText(GlanceFormat.clock(value))
        "percent", "ratio" -> number(unitKey = "charts_units_percent")
        "bpm" -> number(unitKey = "charts_units_bpm")
        "milliseconds" -> number(unitKey = "charts_units_milliseconds")
        "breaths_per_minute" -> number(unitKey = "recovery_units_breaths_per_minute_short")
        "celsius" -> number(unitKey = "charts_units_celsius")
        "count" -> number(digits = if (metric == "vitals_outside" && isWhole(value, precision)) 0 else precision)
        "mg_dl" -> number(unitKey = "charts_units_milligrams_per_decilitre")
        "seconds_per_km" -> FigureText(stopwatch(value), word("activity_units_pace_suffix"))
        "seconds_per_100m" -> FigureText(stopwatch(value), word("activity_units_per100m_suffix").replace(" ", NARROW_NBSP))
        "meters_per_second" -> number(value * 3.6, 1, "activity_units_kmh")
        "meters" -> when {
            metric in WHOLE_METRES -> number(digits = 0, unitKey = "activity_units_meters")
            value >= 1000 -> number(value / 1000, 2, "activity_units_km")
            else -> number(unitKey = "activity_units_meters")
        }
        "seconds" -> FigureText(stopwatch(value))
        "millimeters" -> when (metric) {
            "altitude_gain" -> number(value / 1000, 0, "activity_units_meters")
            "distance" -> (value / 1_000_000).let { number(it, if (abs(it) < 100) 1 else 0, "activity_units_km") }
            else -> number()
        }
        "kcal" -> number(unitKey = "activity_units_kcal_short")
        "grams" -> if (metric in BODY_WEIGHTS) FigureText(GlanceFormat.number(value / 1000, locale, 1), "kg") else number(unitKey = "charts_units_grams")
        "milligrams" -> number(unitKey = "charts_units_milligrams")
        "micrograms" -> number(unitKey = "charts_units_micrograms")
        "milliliters" -> number(value / 1000, 1, "charts_units_litres")
        "steps_per_minute" -> number(unitKey = "activity_units_per_min")
        else -> number()
    }
}

/** Whether [value] is a whole number once it is printed with [precision] decimals. */
private fun isWhole(value: Double, precision: Int): Boolean =
    BigDecimal(value).setScale(precision, RoundingMode.HALF_UP).toDouble().let { it == floor(it) }
