package com.haelan.android.workout

import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.format.WorkoutWords
import com.haelan.android.pages.DayFigure
import com.haelan.android.ui.format.ChartWords
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.format.figureText
import com.haelan.android.ui.format.stopwatch
import com.haelan.android.ui.geometry.ChartPoint
import java.time.ZoneOffset
import java.util.Locale

/** The figure an activity's page is about. */
data class Hero(val label: String, val figure: FigureText, val verdict: String?, val judged: GlanceJudgement?)

/** One of the figures beside each other. */
data class Lead(val label: String, val text: String, val figure: DayFigure, val verdict: String?)

/** The words of the page of one activity. Every verdict is the server's; this only words it. */
class WorkoutPageWords(private val words: Strings, private val locale: Locale) {

    private val chart = ChartWords(words, locale)
    private val types = WorkoutWords(words, locale)

    private fun t(key: String, vararg args: Pair<String, String>) = words.get(key, args.toMap())

    fun title(page: WorkoutPage): String = types.typeLabel(page.type)

    /** "Sat, Sep 5 · 16:20 – 16:56", or the date alone where the server does not say when. */
    fun moment(page: WorkoutPage): String {
        val date = GlanceFormat.headerDate(page.localDate, locale, short = true)
        val times = page.times ?: return date
        fun clock(atMs: Long, offsetMinutes: Int) = GlanceFormat.clock(atMs, ZoneOffset.ofTotalSeconds(offsetMinutes * 60))
        return "$date · ${clock(times.startMs, times.startOffsetMinutes)}$NBSP– ${clock(times.endMs, times.endOffsetMinutes)}"
    }

    fun hero(page: WorkoutPage): Hero? {
        val hero = page.hero ?: return null
        val figure = text(hero.figure) ?: return null
        return Hero(label(HERO_LABELS, hero.key) ?: return null, figure, verdict(hero.figure), hero.figure.judged)
    }

    /** A figure this version has no name for is left out. */
    fun lead(page: WorkoutPage): List<Lead> = page.lead.mapNotNull { (key, figure) ->
        Lead(label(LEAD_LABELS, key) ?: return@mapNotNull null, text(figure)?.toString() ?: return@mapNotNull null, figure, verdict(figure))
    }

    /** What there is to know about where the figures come from; null when they are the watch's own. */
    fun note(page: WorkoutPage): String? {
        val key = page.hero?.key
        return when {
            page.pending -> t("workout_pending")
            key == null || key !in page.filled -> null
            key == "pace" || key == "speed" -> t("workout_filled_rate")
            else -> t("workout_filled")
        }?.replaceFirstChar { it.titlecase(locale) }
    }

    /** "highest 121 bpm", unless it is one of the four already. */
    fun highest(page: WorkoutPage): String? =
        page.highestHeartRate?.takeIf { page.lead.none { it.key == "highestHeartRate" } }?.let(::text)?.let { t("workout_highest", "value" to it.toString()) }

    fun zoneName(zone: Zone): String = t("workout_zone_${zone.name.lowercase(Locale.ROOT)}")

    /** Said under the zones when the watch did not give them. */
    fun zonesNote(page: WorkoutPage): String? =
        if (page.zonesEstimated) t("workout_zones_estimated").replaceFirstChar { it.titlecase(locale) } else null

    fun minutes(minutes: Double): String = figureText("active_zone_minutes", minutes, "minutes", 0, words, locale).toString()

    /** What stands under the two ends of the heart rate's line. */
    fun ends(times: WorkoutTimes): Pair<String, String> = stopwatch(0.0) to stopwatch((times.endMs - times.startMs) / 1000.0)

    private fun text(figure: DayFigure): FigureText? =
        figure.value?.let { figureText(figure.metric, it, figure.unit, figure.precision, words, locale) }

    private fun verdict(figure: DayFigure): String? =
        chart.verdict(ChartPoint("", "", figure.value, standing = figure.standing), figure.unit)

    private fun label(labels: Map<String, String>, key: String): String? = labels[key]?.let { t(it) }

    private companion object {
        const val NBSP = "\u00a0"

        val HERO_LABELS = mapOf(
            "pace" to "workout_pace",
            "speed" to "workout_speed",
            "swimPace" to "workout_swim_pace",
            "movingTime" to "workout_moving_time",
            "elapsed" to "workout_duration",
        )

        /** Four of these stand beside each other, so they are short. */
        val LEAD_LABELS = mapOf(
            "distance" to "workout_distance",
            "movingTime" to "workout_time",
            "averageHeartRate" to "workout_heart_rate",
            "cardioLoad" to "workout_load",
            // Beside the time in motion, pauses and all.
            "elapsed" to "workout_elapsed",
            "calories" to "workout_calories",
            "steps" to "workout_steps",
            "highestHeartRate" to "workout_highest_short",
        )
    }
}
