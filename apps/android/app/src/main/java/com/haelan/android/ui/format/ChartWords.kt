package com.haelan.android.ui.format

import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.Locale

/** What is written on and under a chart. Pure, so a JVM test reads it in both languages. */
class ChartWords(private val words: Strings, private val locale: Locale) {

    private fun t(key: String, vararg args: Pair<String, String>) = words.get(key, args.toMap())

    fun figure(data: ChartData, value: Double): FigureText = figureText(data.metric, value, data.unit, data.precision, words, locale)

    /** A reading as it is printed, or null without a value. */
    fun figure(data: ChartData, point: ChartPoint): FigureText? = point.value?.let { point.figure ?: figure(data, it) }

    /** The highest reading of [data], the first on a tie, or null when it has none. */
    fun highest(data: ChartData): FigureText? = data.points.filter { it.value != null }.maxByOrNull { it.value!! }?.let { figure(data, it) }

    /** The lowest, in the same way. */
    fun lowest(data: ChartData): FigureText? = data.points.filter { it.value != null }.minByOrNull { it.value!! }?.let { figure(data, it) }

    /** A reading's date: "Fri, Sep 4", or "Aug 31 – Sep 6" for a week. */
    fun date(point: ChartPoint): String =
        if (point.from == point.to) GlanceFormat.headerDate(point.from, locale, short = true)
        else "${GlanceFormat.shortDate(point.from, locale)} – ${GlanceFormat.shortDate(point.to, locale)}"

    /**
     * What goes under the columns: a letter for each day within one week, otherwise the first and the
     * last date. Over most of a year those two are nearly the same day, so they name the year instead.
     */
    fun axis(points: List<Pair<String, String>>): List<String> {
        if (points.isEmpty()) return emptyList()
        val first = points.first().first
        val last = points.last().second
        val days = ChronoUnit.DAYS.between(LocalDate.parse(first), LocalDate.parse(last))
        if (days < 7 && points.all { (from, to) -> from == to }) {
            val names = GlanceFormat.weekdays(locale)
            return points.map { (day, _) -> names[LocalDate.parse(day).dayOfWeek.value - 1].second.take(1).uppercase(locale) }
        }
        return ends(first, last)
    }

    /** The first and the last date of a chart, once when they read the same. Over most of a year, or with [months], they are months. */
    fun ends(first: String, last: String, months: Boolean = false): List<String> {
        val long = months || ChronoUnit.DAYS.between(LocalDate.parse(first), LocalDate.parse(last)) > 300
        fun name(date: String) = if (long) GlanceFormat.monthYear(date, locale) else GlanceFormat.shortDate(date, locale)
        return listOf(name(first), name(last)).distinct()
    }

    /** The server's verdict on a reading, with a capital: "Below your usual". Null when it gave none. */
    fun verdict(point: ChartPoint, unit: String): String? {
        val kind = when (unit) {
            "minutes_from_local_midnight" -> "clock_"
            "seconds_per_km", "seconds_per_100m" -> "pace_"
            else -> ""
        }
        val key = when (point.standing) {
            GlanceStanding.WITHIN -> "chart_usual_within"
            GlanceStanding.ABOVE -> "chart_usual_${kind}above"
            GlanceStanding.BELOW -> "chart_usual_${kind}below"
            null -> return null
        }
        return t(key).replaceFirstChar { it.titlecase(locale) }
    }

    val average: String get() = t("chart_average")

    /** What the highest and the lowest reading of [data] are called: a duration is long, a clock time late. */
    fun extremes(data: ChartData): Pair<String, String> = when {
        data.unit == "minutes" && !isShortSpan(data.metric) -> t("chart_longest") to t("chart_shortest")
        data.unit == "minutes_from_local_midnight" -> t("chart_latest") to t("chart_earliest")
        else -> t("chart_highest") to t("chart_lowest")
    }

    /** The button under a reading of one day. */
    fun open(data: ChartData): String = t(if (data.metric.startsWith("sleep_")) "chart_open_night" else "chart_open_day")

    /** A chart as a screen reader hears it: "Steps, Aug 8 to Sep 6, lowest 5,120, highest 13,415". With [months] its points are months. */
    fun spoken(data: ChartData, months: Boolean = false): String {
        val dates = spokenDates(data.title, data.points.map { it.from to it.to }, months)
        val low = lowest(data) ?: return dates
        return "$dates, " + t("chart_spoken_between", "low" to low.toString(), "high" to highest(data).toString())
    }

    /** "Sleep stages, Aug 8 to Sep 6", or [title] alone over nothing. */
    fun spokenDates(title: String, points: List<Pair<String, String>>, months: Boolean = false): String {
        if (points.isEmpty()) return title
        val ends = ends(points.first().first, points.last().second, months)
        return if (ends.size == 1) "$title, ${ends[0]}" else t("chart_spoken", "title" to title, "from" to ends[0], "to" to ends[1])
    }
}
