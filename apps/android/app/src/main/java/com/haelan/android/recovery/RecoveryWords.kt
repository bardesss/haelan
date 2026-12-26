package com.haelan.android.recovery

import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.pages.PeriodHeader
import java.time.LocalDate
import java.util.Locale
import kotlin.math.roundToLong

/** Recovery's figures in words. [strings] finds a text by its resource name. */
class RecoveryWords(private val strings: Strings, private val locale: Locale) {

    private fun t(key: String) = strings.get(key, emptyMap())

    private fun capital(key: String) = t(key).replaceFirstChar { it.titlecase(locale) }

    /** What the score is of: "Today", "Yesterday", or its date. */
    fun day(day: RecoveryDay, today: String): String = when (day.shownDay) {
        today -> t("glance_day_nav_today")
        LocalDate.parse(today).minusDays(1).toString() -> capital("glance_as_of_yesterday")
        else -> GlanceFormat.headerDate(day.shownDay, locale, short = true)
    }

    /** The verdict beside the ring, or why there is no score; null for a score without a verdict. */
    fun verdict(day: RecoveryDay): String? = when {
        day.score == null -> t(if (day.finished) "glance_recovery_unscored_finished" else "glance_recovery_unscored")
        else -> day.band?.let { t("recovery_index_band_${it.name.lowercase()}") }
    }

    /** What the empty ring says. */
    val notScored: String get() = t("glance_recovery_not_scored")

    /** The ring as a screen reader hears it: "Recovery index 64, Around your usual". */
    fun ring(day: RecoveryDay): String {
        val score = day.score ?: return t("glance_recovery_score_unscored")
        return listOfNotNull("${t("glance_recovery_index")} ${score.roundToLong()}", verdict(day)).joinToString(", ")
    }

    /** Over the seven days that end on the day the page is open at. */
    fun lastDays(localDate: String, today: String): String =
        capital(if (localDate == today) "glance_recovery_caption" else "glance_recovery_caption_finished")

    /** Over a period's average, with its dates once it is not the one that ends today. */
    fun average(period: PeriodHeader): String {
        val average = t("recovery_average")
        if (period.to == period.today) return average
        return "$average · ${GlanceFormat.shortDate(period.from, locale)} – ${GlanceFormat.shortDate(period.to, locale)}"
    }

    /** A figure's name. On a [oneDay] page sleep is the week's up to it, which is what the score uses. */
    fun name(figure: RecoveryFigure, oneDay: Boolean): String = t(
        when (figure) {
            RecoveryFigure.HRV -> "glance_recovery_hrv"
            RecoveryFigure.RESTING_HEART_RATE -> "recovery_resting_heart_rate"
            RecoveryFigure.SLEEP -> if (oneDay) "recovery_sleep_week" else "frame_tab_sleep"
            RecoveryFigure.BREATHING -> "recovery_breathing"
        },
    )
}
