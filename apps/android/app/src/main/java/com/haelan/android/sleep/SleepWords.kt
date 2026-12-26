package com.haelan.android.sleep

import com.haelan.android.R
import com.haelan.android.app.Span
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.ui.format.ChartWords
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.format.differenceText
import com.haelan.android.ui.format.figureText
import com.haelan.android.ui.geometry.ChartPoint
import java.util.Locale

/** Every key of [SleepWords] and its resource. */
internal val SLEEP_STRING_IDS: Map<String, Int> = mapOf(
    "sleep_last_night" to R.string.sleep_last_night,
    "sleep_average_night" to R.string.sleep_average_night,
    "sleep_span_night" to R.string.sleep_span_night,
    "sleep_time_asleep" to R.string.sleep_time_asleep,
    "sleep_stage_deep" to R.string.sleep_stage_deep,
    "sleep_stage_light" to R.string.sleep_stage_light,
    "sleep_stage_rem" to R.string.sleep_stage_rem,
    "sleep_stage_awake" to R.string.sleep_stage_awake,
    "sleep_efficiency" to R.string.sleep_efficiency,
    "sleep_lowest_heart_rate" to R.string.sleep_lowest_heart_rate,
    "sleep_breathing" to R.string.sleep_breathing,
    "sleep_skin_temperature" to R.string.sleep_skin_temperature,
    "sleep_bedtime" to R.string.sleep_bedtime,
    "sleep_wake_time" to R.string.sleep_wake_time,
    "sleep_no_night" to R.string.sleep_no_night,
    "sleep_no_nights" to R.string.sleep_no_nights,
)

private val NAMES = mapOf(
    "sleep_asleep_minutes" to "sleep_time_asleep",
    "sleep_deep_minutes" to "sleep_stage_deep",
    "sleep_light_minutes" to "sleep_stage_light",
    "sleep_rem_minutes" to "sleep_stage_rem",
    "sleep_awake_minutes" to "sleep_stage_awake",
    "sleep_efficiency" to "sleep_efficiency",
    "sleep_respiratory_rate" to "sleep_breathing",
    "sleep_temperature" to "sleep_skin_temperature",
    "sleep_bedtime_minutes" to "sleep_bedtime",
    "sleep_waketime_minutes" to "sleep_wake_time",
)

/** What the Sleep page says. [strings] has its own words, [units] those of the shared parts. */
class SleepWords(private val strings: Strings, private val units: Strings, private val locale: Locale) {

    private val chart = ChartWords(units, locale)

    private fun t(key: String) = strings.get(key, emptyMap())

    val spanNight: String get() = t("sleep_span_night")
    val lowestHeartRate: String get() = t("sleep_lowest_heart_rate")
    val noNight: String get() = t("sleep_no_night")
    val noNights: String get() = t("sleep_no_nights")

    /** What the figure the server calls [metric] is called here. */
    fun name(metric: String): String = NAMES[metric]?.let(::t).orEmpty()

    /** "Last night" for the night of [today], and the date of any other, or while today is not known. */
    fun night(date: String, today: String?): String =
        if (date == today) t("sleep_last_night") else GlanceFormat.headerDate(date, locale, short = true)

    /** What the average is of. A stretch that ends before [today], or while that is not known, has its dates in front, a year its months. */
    fun period(header: PeriodHeader, span: Span, today: String?): String {
        val average = t("sleep_average_night")
        if (today != null && header.to >= maxOf(header.today, today)) return average
        val dates = listOf(header.from, header.to).joinToString(" – ") {
            if (span == Span.MONTHS_12) GlanceFormat.monthYear(it, locale) else GlanceFormat.shortDate(it, locale)
        }
        return "$dates · $average"
    }

    /** The server's verdict in words, or null when it gave none. */
    fun verdict(standing: GlanceStanding?, unit: String): String? = chart.verdict(ChartPoint("", "", null, standing = standing), unit)

    fun figure(metric: String, value: Double, unit: String, precision: Int): FigureText =
        figureText(metric, value, unit, precision, units, locale)

    /** The skin temperature as its difference from usual; the reading itself while there is no usual yet. */
    fun skinTemperature(night: NightPage): FigureText? {
        val figure = night.skinTemperature ?: return null
        val difference = night.skinDifference ?: return figure(figure.metric, figure.value ?: return null, figure.unit, figure.precision)
        return differenceText(figure.metric, difference, figure.unit, figure.precision, units, locale)
    }
}
