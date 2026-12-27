package com.haelan.android.recovery

import com.haelan.android.R
import com.haelan.android.app.Span
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.pages.PeriodHeader
import java.time.LocalDate
import java.util.Locale
import kotlin.math.roundToLong

/** Every key [RecoveryWords] asks for, and its resource. A map for the reason GLANCE_STRING_IDS is one. */
internal val RECOVERY_STRING_IDS: Map<String, Int> = mapOf(
    "frame_tab_sleep" to R.string.frame_tab_sleep,
    "glance_as_of_yesterday" to R.string.glance_as_of_yesterday,
    "glance_day_nav_label" to R.string.glance_day_nav_label,
    "glance_day_nav_today" to R.string.glance_day_nav_today,
    "glance_recovery_caption" to R.string.glance_recovery_caption,
    "glance_recovery_caption_finished" to R.string.glance_recovery_caption_finished,
    "glance_recovery_hrv" to R.string.glance_recovery_hrv,
    "glance_recovery_index" to R.string.glance_recovery_index,
    "glance_recovery_not_scored" to R.string.glance_recovery_not_scored,
    "glance_recovery_score_unscored" to R.string.glance_recovery_score_unscored,
    "glance_recovery_unscored" to R.string.glance_recovery_unscored,
    "glance_recovery_unscored_finished" to R.string.glance_recovery_unscored_finished,
    "recovery_average" to R.string.recovery_average,
    "recovery_breathing" to R.string.recovery_breathing,
    "recovery_index_band_above" to R.string.recovery_index_band_above,
    "recovery_index_band_below" to R.string.recovery_index_band_below,
    "recovery_index_band_high" to R.string.recovery_index_band_high,
    "recovery_index_band_low" to R.string.recovery_index_band_low,
    "recovery_index_band_usual" to R.string.recovery_index_band_usual,
    "recovery_period_empty" to R.string.recovery_period_empty,
    "recovery_resting_heart_rate" to R.string.recovery_resting_heart_rate,
    "recovery_sleep_nights" to R.string.recovery_sleep_nights,
    "recovery_sleep_week" to R.string.recovery_sleep_week,
)

/** Recovery's figures in words. [strings] finds a text by its resource name. */
class RecoveryWords(private val strings: Strings, private val locale: Locale) {

    private fun t(key: String) = strings.get(key, emptyMap())

    private fun capital(key: String) = t(key).replaceFirstChar { it.titlecase(locale) }

    /** The day the figures are of: "Today", "Yesterday", or its date, also when [today] is not known. */
    fun day(shown: String, today: String?): String = when (shown) {
        today -> t("glance_day_nav_today")
        today?.let { LocalDate.parse(it).minusDays(1).toString() } -> capital("glance_as_of_yesterday")
        else -> date(shown)
    }

    /** The verdict beside the ring, or why there is no score, which a day that is [over] no longer gets; null for a score without a verdict. */
    fun verdict(day: RecoveryDay, over: Boolean = day.finished): String? = when {
        day.score == null -> t(if (over) "glance_recovery_unscored_finished" else "glance_recovery_unscored")
        else -> day.band?.let { t("recovery_index_band_${it.name.lowercase()}") }
    }

    /** What the empty ring says. */
    val notScored: String get() = t("glance_recovery_not_scored")

    /** The ring as a screen reader hears it: "Recovery index 64". The verdict stands beside it. */
    fun ring(day: RecoveryDay): String {
        val score = day.score ?: return t("glance_recovery_score_unscored")
        return "$index ${score.roundToLong()}"
    }

    /** What the score is called on its own chart. */
    val index: String get() = t("glance_recovery_index")

    /** The choice of one day beside the periods. */
    val spanDay: String get() = t("glance_day_nav_label")

    /** Instead of an average. */
    val noScores: String get() = t("recovery_period_empty")

    /** Over the seven days that end on the day the page is open at. */
    fun lastDays(localDate: String, today: String?): String =
        capital(if (localDate == today) "glance_recovery_caption" else "glance_recovery_caption_finished")

    /** What the average is of. A period that ends before [today], or while that is not known, has its dates in front, a year its months. */
    fun average(period: PeriodHeader, span: Span, today: String?): String {
        val average = t("recovery_average")
        if (today != null && period.to >= maxOf(period.today, today)) return average
        val dates = listOf(period.from, period.to).joinToString(" – ") {
            if (span == Span.MONTHS_12) GlanceFormat.monthYear(it, locale) else GlanceFormat.shortDate(it, locale)
        }
        return "$dates · $average"
    }

    /** A day among others: "Sat, Sep 5". */
    fun date(localDate: String): String = GlanceFormat.headerDate(localDate, locale, short = true)

    /** A figure's name on one day, where sleep is that of the seven nights up to it: what the score uses. */
    fun nameOnDay(figure: RecoveryFigure, isToday: Boolean): String = when {
        figure != RecoveryFigure.SLEEP -> name(figure)
        isToday -> t("recovery_sleep_week")
        else -> t("recovery_sleep_nights")
    }

    /** A figure's name over a chart, whose every point is one day. */
    fun nameOnChart(figure: RecoveryFigure): String = nameOnDay(figure, isToday = false)

    /** A figure's name over a period. */
    fun name(figure: RecoveryFigure): String = t(
        when (figure) {
            RecoveryFigure.HRV -> "glance_recovery_hrv"
            RecoveryFigure.RESTING_HEART_RATE -> "recovery_resting_heart_rate"
            RecoveryFigure.SLEEP -> "frame_tab_sleep"
            RecoveryFigure.BREATHING -> "recovery_breathing"
        },
    )
}
