package com.haelan.android.dashboard

import com.haelan.android.glance.Glance
import com.haelan.android.glance.GlanceFigure
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.PaceStanding
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.GlanceWords
import com.haelan.android.glance.format.Strings
import com.haelan.android.glance.format.WorkoutWords
import com.haelan.android.glance.format.WorthNotingLine
import com.haelan.android.glance.format.WorthNotingWords
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.format.figureText
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.Locale
import kotlin.math.abs

/** A tile's words. [detail] is the line under its picture. */
data class TileText(val label: String, val figure: FigureText, val detail: String? = null, val judged: GlanceJudgement? = null)

/** What there is to say of the day in one row: the first of it, and how many more there are. */
data class NotingText(val name: String, val value: String, val more: String?)

/** The dashboard's words. [strings] finds a text by its resource name; clock times are read in [zone]. */
class DashboardWords(private val strings: Strings, private val locale: Locale, private val zone: ZoneId) {

    private val glanceWords = GlanceWords(strings, locale, zone)
    private val workoutWords = WorkoutWords(strings, locale)
    private val notingWords = WorthNotingWords(strings, locale)

    private fun t(key: String, vararg args: Pair<String, String>) = strings.get(key, args.toMap())

    private fun text(figure: GlanceFigure): FigureText? =
        figure.value?.let { figureText(figure.metric, it, figure.unit, precision = 0, strings, locale) }

    /** "Today", or the date of a past day, and of every day while [today] is not known. */
    fun title(day: String, today: String?): String =
        if (day == today) t("glance_day_nav_today") else GlanceFormat.headerDate(day, locale, short = true)

    /** The recovery index against the usual, in words. */
    fun recovery(glance: Glance): String? = glanceWords.bandWords(glance.recovery.band)

    /** The two readings beside the ring, those there are. */
    fun recoveryReadings(glance: Glance): List<Pair<String, FigureText>> = listOfNotNull(
        text(glance.recovery.hrv)?.let { t("glance_recovery_hrv") to it },
        text(glance.recovery.restingHeartRate)?.let { t("glance_recovery_rhr") to it },
    )

    fun ringSpoken(glance: Glance): String = glanceWords.ringDescription(glance.recovery)

    /** The time asleep, over when it was. As the [top] card it says how it compares, if the server judged that. */
    fun sleep(glance: Glance, top: Boolean = false): TileText? {
        val night = glance.sleep ?: return null
        val figure = text(night.asleep) ?: return null
        // Each end by the clock it was slept by, wherever the person is now.
        fun clock(atMs: Long, offsetMinutes: Int) = GlanceFormat.clock(atMs, ZoneOffset.ofTotalSeconds(offsetMinutes * 60))
        val times = "${clock(night.startMs, night.startOffsetMinutes)} – ${clock(night.endMs, night.endOffsetMinutes)}"
        val usual = if (top) usual(night.asleep) else null
        return TileText(t("frame_tab_sleep"), figure, usual ?: times, if (usual == null) null else night.asleep.judged)
    }

    /** Today's steps against the pace by now, a past day's against its usual. */
    fun steps(glance: Glance): TileText? {
        val steps = glance.day.steps
        val figure = text(steps) ?: return null
        val pace = if (glance.finished) null else glanceWords.paceLine(glance.day.stepsPace)
        return when {
            pace != null -> TileText(
                t("glance_today_steps"), figure, pace.word,
                // Behind is no verdict yet: the day is still going.
                GlanceJudgement.BETTER.takeIf { pace.standing == PaceStanding.AHEAD },
            )
            glance.finished -> TileText(t("glance_today_steps"), figure, usual(steps), steps.judged)
            else -> TileText(t("glance_today_steps"), figure)
        }
    }

    /** The last reading of today over today's lowest and highest; of a day that is over only those two. */
    fun heartRate(glance: Glance, current: Boolean = true): TileText? {
        val points = heartRates(glance)
        val last = points.maxByOrNull { it.utcMs }?.mean ?: return null
        fun bpm(value: Double) = figureText("heart_rate", value, "bpm", precision = 0, strings, locale)
        val low = bpm(points.minOf { it.min ?: it.mean!! })
        val high = bpm(points.maxOf { it.max ?: it.mean!! })
        val label = t("type_heart_rate")
        return if (glance.finished || !current) TileText(label, FigureText("${low.number} – ${high.number}", low.unit))
        else TileText(label, bpm(last), t("dashboard_range_today", "low" to low.number, "high" to high.number))
    }

    fun heartRateSpoken(glance: Glance, current: Boolean = true): String = glanceWords.traceDescription(glance.day.heartRate, glance.finished || !current)

    fun active(glance: Glance, current: Boolean = true): TileText? {
        val figure = text(glance.day.activeMinutes) ?: return null
        val week = glance.week.activeMinutes?.let {
            t(if (glance.finished || !current) "dashboard_that_week" else "dashboard_this_week", "value" to GlanceFormat.duration(it.total, locale))
        }
        return TileText(t("glance_week_active"), figure, week)
    }

    /** Younger is green and older red, as on the website. */
    fun bodyAge(bodyAge: BodyAge): TileText {
        val years = "years" to GlanceFormat.number(abs(bodyAge.gap), locale, 1)
        val (detail, judged) = when {
            bodyAge.gap < 0 -> t("dashboard_younger", years) to GlanceJudgement.BETTER
            bodyAge.gap > 0 -> t("dashboard_older", years) to GlanceJudgement.WORSE
            else -> t("dashboard_same_age") to null
        }
        return TileText(t("more_body_age"), FigureText(GlanceFormat.number(bodyAge.years, locale, 1)), detail, judged)
    }

    /** The latest activity by its distance, or by its time when it has none, and how many more there were. */
    fun activity(glance: Glance): TileText? {
        val all = activities(glance)
        val latest = all.firstOrNull() ?: return null
        val sport = workoutWords.typeLabel(latest.summary.exerciseType)
        val minutes = (latest.endMs - latest.startMs) / 60_000.0
        val lasted = figureText("active_minutes", minutes, "minutes", precision = 0, strings, locale)
        val metres = latest.summary.distanceMeters?.takeIf { it > 0 }
        val start = GlanceFormat.clock(latest.startMs, ZoneOffset.ofTotalSeconds(latest.startOffsetMinutes * 60))
        return TileText(
            label = listOfNotNull(sport, more(all.size - 1)).joinToString(" "),
            figure = metres?.let { figureText("distance", it * 1000, "millimeters", precision = 0, strings, locale) } ?: lasted,
            detail = if (metres == null) start else "$start · $lasted",
        )
    }

    /** Everything worth noting about the day; empty on an ordinary one. */
    fun notings(glance: Glance): List<WorthNotingLine> = notingWords.lines(glance.worthNoting, glance.today)

    /** The row for [lines], or null when there is nothing to note. */
    fun noting(lines: List<WorthNotingLine>): NotingText? =
        lines.firstOrNull()?.let { NotingText(it.name, it.value, more(lines.size - 1)) }

    private fun more(count: Int): String? = if (count > 0) t("dashboard_more", "count" to "$count") else null

    /** The server's verdict on [figure] in words, or null when it gave none. */
    private fun usual(figure: GlanceFigure): String? = when (figure.standing) {
        GlanceStanding.WITHIN -> t("chart_usual_within")
        GlanceStanding.ABOVE -> t("chart_usual_above")
        GlanceStanding.BELOW -> t("chart_usual_below")
        null -> null
    }?.replaceFirstChar { it.uppercase(locale) }
}
