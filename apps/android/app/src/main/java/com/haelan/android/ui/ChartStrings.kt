package com.haelan.android.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import com.haelan.android.R
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.ui.glanceLocale
import com.haelan.android.ui.format.ChartWords
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.format.figureText
import java.util.Locale

/** Every key a figure or a chart asks for, and its resource. A map for the reason GLANCE_STRING_IDS is one. */
internal val CHART_STRING_IDS: Map<String, Int> = mapOf(
    "activity_units_cm" to R.string.activity_units_cm,
    "activity_units_kcal_short" to R.string.activity_units_kcal_short,
    "activity_units_km" to R.string.activity_units_km,
    "activity_units_kmh" to R.string.activity_units_kmh,
    "activity_units_meters" to R.string.activity_units_meters,
    "activity_units_min" to R.string.activity_units_min,
    "activity_units_ms" to R.string.activity_units_ms,
    "activity_units_pace_suffix" to R.string.activity_units_pace_suffix,
    "activity_units_per100m_suffix" to R.string.activity_units_per100m_suffix,
    "activity_units_per_min" to R.string.activity_units_per_min,
    "chart_average" to R.string.chart_average,
    "chart_earliest" to R.string.chart_earliest,
    "chart_highest" to R.string.chart_highest,
    "chart_latest" to R.string.chart_latest,
    "chart_longest" to R.string.chart_longest,
    "chart_lowest" to R.string.chart_lowest,
    "chart_open_day" to R.string.chart_open_day,
    "chart_open_night" to R.string.chart_open_night,
    "chart_shortest" to R.string.chart_shortest,
    "chart_spoken" to R.string.chart_spoken,
    "chart_spoken_between" to R.string.chart_spoken_between,
    "chart_usual_above" to R.string.chart_usual_above,
    "chart_usual_below" to R.string.chart_usual_below,
    "chart_usual_clock_above" to R.string.chart_usual_clock_above,
    "chart_usual_clock_below" to R.string.chart_usual_clock_below,
    "chart_usual_pace_above" to R.string.chart_usual_pace_above,
    "chart_usual_pace_below" to R.string.chart_usual_pace_below,
    "chart_usual_within" to R.string.chart_usual_within,
    "charts_units_bpm" to R.string.charts_units_bpm,
    "charts_units_celsius" to R.string.charts_units_celsius,
    "charts_units_grams" to R.string.charts_units_grams,
    "charts_units_litres" to R.string.charts_units_litres,
    "charts_units_micrograms" to R.string.charts_units_micrograms,
    "charts_units_milligrams" to R.string.charts_units_milligrams,
    "charts_units_milligrams_per_decilitre" to R.string.charts_units_milligrams_per_decilitre,
    "charts_units_milliseconds" to R.string.charts_units_milliseconds,
    "charts_units_percent" to R.string.charts_units_percent,
    "recovery_units_breaths_per_minute_short" to R.string.recovery_units_breaths_per_minute_short,
)

/** The words and the locale of the parts in this package, in the language the resources resolved to. */
class PartText internal constructor(val words: Strings, val locale: Locale) {
    val chart = ChartWords(words, locale)

    fun figure(metric: String, value: Double, unit: String, precision: Int): FigureText =
        figureText(metric, value, unit, precision, words, locale)
}

/** The strings [ids] names, in the language the resources resolved to. A page makes its words from them. */
@Composable
fun rememberStrings(ids: Map<String, Int>): Strings {
    val resources = LocalResources.current
    // Read under the configuration, so a change of language reads it again.
    return remember(resources, LocalConfiguration.current, ids) {
        object : Strings {
            override fun has(key: String) = key in ids
            override fun get(key: String, args: Map<String, String>) =
                Strings.fill(resources.getString(checkNotNull(ids[key]) { "no string resource for $key" }), args)
        }
    }
}

@Composable
fun rememberPartText(): PartText {
    val strings = rememberStrings(CHART_STRING_IDS)
    val locale = stringResource(R.string.glance_locale)
    return remember(strings, locale) { PartText(strings, glanceLocale(locale)) }
}
