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
import java.math.BigDecimal
import java.math.RoundingMode
import java.time.ZoneOffset
import java.util.Locale

/** The figure an activity's page is about. */
data class Hero(val label: String, val figure: FigureText, val verdict: String?, val judged: GlanceJudgement?)

/** One of the figures beside each other. */
data class Lead(val label: String, val text: String, val figure: DayFigure, val verdict: String?)

/** One exercise on its card. [spoken] is all of it for a screen reader, which would read "×" as a sign. */
data class ExerciseLine(val name: String, val sets: String, val best: String?, val spoken: String)

/** The words of the page of one activity. Every verdict is the server's; this only words it. */
class WorkoutPageWords(private val words: Strings, private val locale: Locale) {

    private val chart = ChartWords(words, locale)
    private val types = WorkoutWords(words)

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

    /** "3 sets" and "best 24 kg × 15" for each exercise the server names. */
    fun exercises(exercises: Exercises): List<ExerciseLine> = exercises.first.map { (name, count, set) ->
        val sets = counted("workout_sets", count.toDouble())
        val best = set?.let { t("workout_best_set", "value" to written(it)) }
        val spoken = set?.let { t("workout_best_set", "value" to figures(it).joinToString(", ")) }
        ExerciseLine(name, sets, best, listOfNotNull(name, sets, spoken).joinToString(", "))
    }

    /** "and 2 more", or null when every exercise is named. */
    fun moreExercises(exercises: Exercises): String? =
        (exercises.total - exercises.first.size).takeIf { it > 0 }?.let { t("workout_exercises_more", "count" to "$it") }

    /** "24 kg × 15", "12 reps" or "60 s": whatever was logged of it. */
    private fun written(set: BestSet): String {
        if (set.kg == null) return figures(set).joinToString(" · ")
        val done = listOfNotNull(set.reps?.let(::amount), set.seconds?.let(::time))
        return "${kilograms(set.kg)}$NBSP×$NBSP${done.joinToString(" · ")}"
    }

    private fun figures(set: BestSet): List<String> =
        listOfNotNull(set.kg?.let(::kilograms), set.reps?.let { counted("workout_reps", it) }, set.seconds?.let(::time))

    private fun kilograms(kg: Double) = "${amount(kg)}${NBSP}kg"

    /** Seconds as such up to a minute, and a stopwatch after it. */
    private fun time(seconds: Double) = if (seconds <= 60) "${amount(seconds)}${NBSP}s" else stopwatch(seconds)

    /** With the decimals it was logged with, of which the server sends two at most. */
    private fun amount(value: Double): String {
        val decimals = BigDecimal.valueOf(value).setScale(2, RoundingMode.HALF_UP).stripTrailingZeros().scale()
        return GlanceFormat.number(value, locale, maxOf(decimals, 0))
    }

    private fun counted(key: String, count: Double) =
        t(if (count == 1.0) "${key}_one" else "${key}_other", "count" to amount(count), "value" to amount(count)).replace(" ", NBSP)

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
