package com.haelan.android.health

import com.haelan.android.R
import com.haelan.android.glance.GlanceBaseline
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.ui.RangeValues
import com.haelan.android.ui.format.ChartWords
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.format.differenceText
import com.haelan.android.ui.format.figureText
import com.haelan.android.ui.geometry.ChartPoint
import java.time.Instant
import java.util.Locale

/** Every key of [HealthWords] and its resource. */
internal val HEALTH_STRING_IDS: Map<String, Int> = mapOf(
    "health_outside" to R.string.health_outside,
    "health_of" to R.string.health_of,
    "health_per_day" to R.string.health_per_day,
    "health_average" to R.string.health_average,
    "health_average_judged" to R.string.health_average_judged,
    "health_thin_usual" to R.string.health_thin_usual,
    "health_too_few_days" to R.string.health_too_few_days,
    "health_resting_heart_rate" to R.string.health_resting_heart_rate,
    "health_hrv" to R.string.health_hrv,
    "health_breathing" to R.string.health_breathing,
    "health_breathing_asleep" to R.string.health_breathing_asleep,
    "health_oxygen" to R.string.health_oxygen,
    "health_skin_temperature" to R.string.health_skin_temperature,
    "health_glucose" to R.string.health_glucose,
    "health_body_temperature" to R.string.health_body_temperature,
    "health_ecg" to R.string.health_ecg,
    "health_rhythm" to R.string.health_rhythm,
    "health_alert" to R.string.health_alert,
    "health_result_normal_sinus_rhythm" to R.string.health_result_normal_sinus_rhythm,
    "health_result_atrial_fibrillation" to R.string.health_result_atrial_fibrillation,
    "health_result_inconclusive" to R.string.health_result_inconclusive,
    "health_result_inconclusive_high_heart_rate" to R.string.health_result_inconclusive_high_heart_rate,
    "health_result_inconclusive_low_heart_rate" to R.string.health_result_inconclusive_low_heart_rate,
    "health_result_unreadable" to R.string.health_result_unreadable,
    "health_result_not_analyzed" to R.string.health_result_not_analyzed,
    "health_result_result_classification_unspecified" to R.string.health_result_result_classification_unspecified,
    "health_result_not_recognised" to R.string.health_result_not_recognised,
    "health_not_assessed" to R.string.health_not_assessed,
    "health_nothing_today" to R.string.health_nothing_today,
    "health_nothing_day" to R.string.health_nothing_day,
    "health_nothing_period" to R.string.health_nothing_period,
)

private val NAMES = mapOf(
    OUTSIDE to "health_outside",
    "resting_heart_rate" to "health_resting_heart_rate",
    "daily_hrv" to "health_hrv",
    "respiratory_rate" to "health_breathing",
    "sleep_respiratory_rate" to "health_breathing_asleep",
    "daily_spo2" to "health_oxygen",
    "sleep_temperature" to "health_skin_temperature",
    "blood_glucose" to "health_glucose",
    "core_body_temperature" to "health_body_temperature",
)

private const val SKIN = "sleep_temperature"

/** A row about something the device recorded: its [name], when, and what it said. */
data class EventLine(val name: String, val time: String, val said: String)

/** What the Health page says. [strings] has its own words, [units] those of the shared parts. */
class HealthWords(private val strings: Strings, private val units: Strings, private val locale: Locale) {

    private val chart = ChartWords(units, locale)

    private fun t(key: String, vararg args: Pair<String, String>) = strings.get(key, args.toMap())

    /** What the figure the server calls [metric] is called here; one of a later server keeps the server's word, as on the website. */
    fun name(metric: String): String = NAMES[metric]?.let { t(it) } ?: metric

    fun date(localDate: String): String = GlanceFormat.headerDate(localDate, locale, short = true)

    /** The name over a day's count, with the date of any day but [today], which is null while no day may be called that. */
    fun label(date: String, today: String?): String =
        if (date == today) t("health_outside") else date(date) + SEPARATOR + t("health_outside")

    /** The name over a period's count, with the period's own dates unless it ends today. */
    fun label(header: PeriodHeader, today: String?): String =
        if (header.to == today) t("health_outside") else dates(header) + SEPARATOR + t("health_outside")

    /** "Aug 8 – Sep 6". */
    fun dates(header: PeriodHeader): String = chart.ends(header.from, header.to).joinToString(" – ")

    /** "2 of 5". */
    fun count(count: Outside): FigureText = FigureText("${count.outside}", t("health_of", "of" to "${count.of}"))

    /** "1.4 a day", for a period that has days with a count but no count of its own. */
    fun perDay(perDay: PeriodFigure): FigureText? = average(perDay)?.let { FigureText(it, t("health_per_day")) }

    /** "On average 1.4 a day, within your usual". */
    fun averageLine(perDay: PeriodFigure): String? {
        val value = average(perDay) ?: return null
        val key = when (perDay.standing) {
            GlanceStanding.WITHIN -> "chart_usual_within"
            GlanceStanding.ABOVE -> "chart_usual_above"
            GlanceStanding.BELOW -> "chart_usual_below"
            null -> return t("health_average", "value" to value)
        }
        return t("health_average_judged", "value" to value, "verdict" to units.get(key, emptyMap()))
    }

    private fun average(perDay: PeriodFigure): String? =
        perDay.value?.let { figure(perDay.metric, it, perDay.unit, perDay.precision).toString() }

    /** Why there is no count, as a sentence. */
    fun noCount(why: NoCount): String = t(
        when (why) {
            NoCount.TOO_FEW_DAYS -> "health_too_few_days"
            NoCount.THIN_USUAL -> "health_thin_usual"
        },
    ).replaceFirstChar { it.titlecase(locale) }

    fun figure(metric: String, value: Double, unit: String, precision: Int): FigureText = figureText(metric, value, unit, precision, units, locale)

    /**
     * A vital as its row has it: its value, and the skin temperature as its [skinDifference] from
     * usual, or as the reading itself while there is none.
     */
    fun vital(metric: String, value: Double, unit: String, precision: Int, skinDifference: Double?): FigureText =
        if (metric == SKIN && skinDifference != null) differenceText(metric, skinDifference, unit, precision, units, locale)
        else figure(metric, value, unit, precision)

    /** Where a vital lies in its usual range. Null when the server did not say on which side: a mark beside the range would. */
    fun range(value: Double, usual: GlanceBaseline?, standing: GlanceStanding?, judged: GlanceJudgement?, unit: String): RangeValues? {
        val verdict = chart.verdict(ChartPoint("", "", null, standing = standing), unit) ?: return null
        return usual?.let { RangeValues(value, it.low, it.high, judged, verdict) }
    }

    /** What the device recorded, in the website's words. Nothing here says what it means. */
    fun event(event: HealthEvent): EventLine {
        val started = GlanceFormat.clock(event.startMs, event.startOffset)
        return when (event.kind) {
            EventKind.ECG -> EventLine(t("health_ecg"), date(event.date) + SEPARATOR + started, result(event.result))
            // An alert is about a stretch of time, so its start alone would say something else.
            EventKind.RHYTHM -> EventLine(
                t("health_rhythm"), listOfNotNull(date(event.date), until(event)?.let { "$started – $it" }).joinToString(SEPARATOR), t("health_alert"),
            )
        }
    }

    /** When it ended, with the date if that is another day. */
    private fun until(event: HealthEvent): String? {
        val end = GlanceFormat.clock(event.endMs ?: return null, event.endOffset ?: return null)
        val day = Instant.ofEpochMilli(event.endMs).atOffset(event.endOffset).toLocalDate().toString()
        return if (day == event.date) end else "${date(day)} $end"
    }

    private fun result(result: String?): String {
        val key = "health_result_${result?.lowercase(Locale.ROOT)}"
        return t(if (strings.has(key)) key else "health_result_not_recognised")
    }

    /** [app] is the app's own name. */
    fun notAssessed(app: String): String = t("health_not_assessed", "name" to app)

    fun nothing(date: String, today: String?): String =
        if (date == today) t("health_nothing_today") else t("health_nothing_day", "date" to date(date))

    /** [header] is null while the page already has the period's dates, or does not know them yet. */
    fun nothing(header: PeriodHeader?, today: String?): String =
        listOfNotNull(header?.takeIf { it.to != today }?.let(::dates), t("health_nothing_period")).joinToString(SEPARATOR)

    private companion object {
        const val SEPARATOR = " · "
    }
}
