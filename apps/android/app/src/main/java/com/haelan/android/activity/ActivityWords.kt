package com.haelan.android.activity

import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.PaceStanding
import com.haelan.android.glance.WorkoutSession
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.format.WorkoutWords
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.ui.format.ChartWords
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.format.figureText
import com.haelan.android.ui.geometry.ChartPoint
import java.time.ZoneOffset
import java.util.Locale
import kotlin.math.roundToLong

/** A verdict in words, and what it means for the person. */
data class Verdict(val text: String, val judged: GlanceJudgement?)

/** One activity of a day on one line: what it was, when and how long, and how far. */
data class SessionLine(val name: String, val detail: String, val value: String, val excluded: String?)

/** The words of the Activity page. Every verdict is the server's; this only words it. */
class ActivityWords(private val words: Strings, private val locale: Locale) {

    private val chart = ChartWords(words, locale)
    private val workouts = WorkoutWords(words)

    private fun t(key: String, vararg args: Pair<String, String>) = words.get(key, args.toMap())

    fun figure(metric: String, value: Double, unit: String, precision: Int = 0): FigureText = figureText(metric, value, unit, precision, words, locale)

    /** "Today" when it [isToday], and any other day's date: "Sat, Sep 5". */
    fun day(glance: Glance, isToday: Boolean): String = if (glance.finished || !isToday) GlanceFormat.headerDate(glance.today, locale, short = true) else t("glance_today_title")

    /** The name over a day's steps: "Sat, Sep 5 · Steps". */
    fun daySteps(glance: Glance, isToday: Boolean): String = day(glance, isToday) + SEPARATOR + t("glance_today_steps")

    /** A finished day against its usual; today against the count usual by this time, since its total is still growing. */
    fun stepsVerdict(glance: Glance): Verdict? {
        if (glance.finished) return verdict(glance.day.steps.standing, glance.day.steps.judged)
        return when (glance.day.stepsPace?.standing) {
            PaceStanding.AHEAD -> Verdict(t("glance_pace_ahead"), GlanceJudgement.BETTER)
            PaceStanding.ON -> Verdict(t("glance_pace_on"), null)
            PaceStanding.BEHIND -> Verdict(t("glance_pace_behind"), null)
            null -> null
        }
    }

    /** The name over a period's steps, with the period's own dates unless it [endsToday]. */
    fun periodSteps(header: PeriodHeader, endsToday: Boolean): String {
        val steps = t("activity_steps_a_day")
        if (header.to == header.today && endsToday) return steps
        return chart.axis(listOf(header.from to header.to)).joinToString(" – ") + SEPARATOR + steps
    }

    fun verdict(figure: PeriodFigure): Verdict? = verdict(figure.standing, figure.judged)

    private fun verdict(standing: GlanceStanding?, judged: GlanceJudgement?): Verdict? =
        chart.verdict(ChartPoint("", "", null, standing = standing), "count")?.let { Verdict(it, judged) }

    /** The server sends it as it was measured: "44.2", and "44" when it is whole. */
    fun vo2Max(vo2Max: Vo2Max): FigureText = FigureText(GlanceFormat.number(vo2Max.value, locale, if (vo2Max.value % 1.0 == 0.0) 0 else 1))

    fun trend(vo2Max: Vo2Max): String? = vo2Max.trend?.let { t("activity_vo2max_${it.name.lowercase(Locale.ROOT)}") }

    fun sportName(sport: Sport): String = workouts.typeLabel(sport.type)

    /** "2 × · 7.3 km", or how long it took where there is no distance: "1 × · 54 min". */
    fun sportAmount(sport: Sport): String {
        val amount = sport.distanceMeters?.let { distance(sport.type, it) } ?: minutes((sport.seconds / 60).roundToLong())
        return t("activity_times", "count" to GlanceFormat.number(sport.count.toDouble(), locale)).replace(" ", NBSP) + SEPARATOR + amount
    }

    /** "Aug 21 · 13,415". */
    fun busiest(day: BusiestDay): String =
        GlanceFormat.shortDate(day.localDate, locale).replace(" ", NBSP) + SEPARATOR + figure("steps", day.steps, "count")

    /** Minutes of a zone, as the website counts them: always in minutes. */
    fun zoneMinutes(value: Double): String = figure("active_zone_minutes", value, "minutes").toString()

    fun session(session: WorkoutSession): SessionLine {
        val summary = session.summary
        val length = "${GlanceFormat.number(((session.endMs - session.startMs) / 60_000.0).roundToLong().toDouble(), locale)}$NBSP${t("activity_units_min")}"
        val far = summary.distanceMeters?.let { distance(summary.exerciseType, it) }
        val detail = listOfNotNull(
            GlanceFormat.clock(session.startMs, ZoneOffset.ofTotalSeconds(session.startOffsetMinutes * 60)),
            // Without a distance the time stands at the end of the line instead.
            length.takeIf { far != null },
            summary.averageHeartRateBpm?.let { figure("average_heart_rate", it, "bpm").toString() },
        )
        val excluded = when {
            !session.excluded -> null
            session.excludeReason != null -> t("activity_sessions_excluded", "reason" to session.excludeReason)
            else -> t("activity_sessions_excluded_no_reason")
        }
        return SessionLine(workouts.typeLabel(summary.exerciseType), detail.joinToString(SEPARATOR), far ?: length, excluded)
    }

    /** The website's distanceText: a swim in whole metres, the rest in kilometres from one on. */
    private fun distance(type: String?, meters: Double): String = when {
        type in SWIMS -> figure("swimDistance", meters, "meters")
        meters < 1000 -> figure("distance", meters, "meters")
        else -> figure("distance", meters * 1000, "millimeters")
    }.toString()

    private fun minutes(total: Long): String =
        if (total < 60) "$total$NBSP${t("activity_units_min")}" else GlanceFormat.duration(total.toDouble(), locale).replace(" ", NBSP)

    private companion object {
        const val SEPARATOR = " · "
        const val NBSP = "\u00a0"

        /** Core's swim category (packages/core/src/api/exerciseCategory.ts). */
        val SWIMS = setOf("SWIMMING", "SWIMMING_POOL", "SWIMMING_OPEN_WATER")
    }
}
