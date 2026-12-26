package com.haelan.android.glance.format

import com.haelan.android.glance.WorthNoting
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToLong

/**
 * One row of the strip: its name, its value and what is said of it, the web path it opens, and the
 * title the opened page's top bar shows.
 */
data class WorthNotingLine(val name: String, val value: String, val note: String, val path: String, val pageTitle: String)

/**
 * The strip's words, as the web's worthNotingText.ts writes them, a record's as its Records page
 * does (pages/records/recordsText.ts). Which items there are, and in what order, is the server's
 * answer; nothing here judges a value.
 *
 * A metric, a sport or a record this app has no words for gives no line, so a newer server's item
 * goes missing on its own instead of printing a key.
 */
class WorthNotingWords(private val strings: Strings, private val locale: Locale) {

    private fun t(key: String, vararg args: Pair<String, String>): String = strings.get(key, args.toMap())

    /** The lines for [items] in the order they came; [day] is the glance's own, which the links open on. */
    fun lines(items: List<WorthNoting>, day: String): List<WorthNotingLine> = items.mapNotNull { item ->
        when (item) {
            is WorthNoting.Vital -> vital(item, day)
            is WorthNoting.DayRecord -> dayRecord(item)
            is WorthNoting.SessionRecord -> sessionRecord(item)
            is WorthNoting.WeighIn -> weighIn(item, day)
        }
    }

    private fun vital(item: WorthNoting.Vital, day: String): WorthNotingLine? {
        val (name, unit) = when (item.metric) {
            "daily_spo2" -> "glance_worth_noting_oxygen" to "charts_units_percent"
            "sleep_temperature" -> "glance_worth_noting_skin_temperature" to "charts_units_celsius"
            else -> return null
        }
        return WorthNotingLine(
            name = t(name),
            value = measured(item.value, unit, precision = 1),
            note = t(if (item.above) "glance_worth_noting_well_above" else "glance_worth_noting_well_below"),
            path = "/health?range=week&on=$day",
            pageTitle = t("health_title"),
        )
    }

    private fun dayRecord(item: WorthNoting.DayRecord): WorthNotingLine? {
        // Steps say what they are in the value ("21,304 steps"), so the note is the day alone.
        if (item.metric == "steps") return record(stepsText(item.value), t("glance_worth_noting_best_day"), item.more, "/records")
        val metric = "records_metric_${item.metric}"
        if (!strings.has(metric)) return null
        val value = when (item.metric) {
            "distance" -> kilometres(item.value / 1_000_000)
            "floors" -> GlanceFormat.number(item.value, locale)
            "active_energy", "total_calories" -> measured(item.value, "activity_units_kcal_short")
            else -> return null
        }
        return record(value, lowerFirst(t("records_titled_day", "metric" to t(metric))), item.more, "/records")
    }

    private fun sessionRecord(item: WorthNoting.SessionRecord): WorthNotingLine? {
        val sport = "records_categories_${item.category}"
        val name = "records_sessions_${item.record.replace('-', '_')}"
        if (!strings.has(sport) || !strings.has(name)) return null
        val value = when {
            item.record == "longest" -> noBreak(GlanceFormat.duration(item.value / 60_000, locale))
            item.record == "furthest" -> distance(item.category, item.value)
            item.record == "most-climb" -> measured(item.value, "activity_units_meters")
            item.record.startsWith("fastest-") -> stopwatch(item.value)
            else -> return null
        }
        val title = t("records_titled", "record" to t(name), "sport" to t(sport).lowercase(locale))
        return record(value, lowerFirst(title), item.more, "/records#${item.category}")
    }

    private fun record(value: String, note: String, more: Int, path: String) = WorthNotingLine(
        name = t("glance_worth_noting_record"),
        value = value,
        note = if (more > 0) t(plural("glance_worth_noting_more", more.toLong()), "note" to note, "count" to "$more") else note,
        path = path,
        pageTitle = t("records_title"),
    )

    private fun weighIn(item: WorthNoting.WeighIn, day: String): WorthNotingLine {
        val notes = listOfNotNull(
            item.gapDays?.let { t("glance_worth_noting_first_in", "days" to "$it") },
            item.up?.let { t(if (it) "glance_worth_noting_up" else "glance_worth_noting_down") },
        )
        return WorthNotingLine(
            name = t("glance_worth_noting_weight"),
            // The unit is written out, as the web's kg() writes it: it is the same in every language.
            value = noBreak("${GlanceFormat.number(item.value / 1000, locale, 1)} kg"),
            note = notes.joinToString(", "),
            path = "/weight?range=month&on=$day",
            pageTitle = t("weight_title"),
        )
    }

    private fun measured(value: Double, unit: String, precision: Int = 0): String =
        noBreak("${GlanceFormat.number(value, locale, precision)} ${t(unit)}")

    private fun stepsText(steps: Double): String =
        noBreak(t(plural("records_steps", steps.roundToLong()), "value" to GlanceFormat.number(steps, locale)))

    /** The web's distanceText: a swim, and anything under a kilometre, in whole metres. */
    private fun distance(category: String, meters: Double): String =
        if (category == "swim" || meters < 1000) measured(meters, "activity_units_meters") else kilometres(meters / 1000)

    /** One decimal below a hundred kilometres and none from there, as the web prints every total. */
    private fun kilometres(km: Double): String = measured(km, "activity_units_km", precision = if (abs(km) < 100) 1 else 0)

    /** Seconds as a stopwatch reads them, "25:05" and "1:45:00": the web's formatStopwatch. */
    private fun stopwatch(seconds: Double): String {
        val total = seconds.roundToLong()
        val hours = total / 3600
        val minutes = total % 3600 / 60
        val rest = (total % 60).toString().padStart(2, '0')
        return if (hours > 0) "$hours:${minutes.toString().padStart(2, '0')}:$rest" else "$minutes:$rest"
    }

    /** The web's plural keys: English and Dutch both keep `_one` for 1 alone. */
    private fun plural(key: String, count: Long): String = if (count == 1L) "${key}_one" else "${key}_other"

    private fun lowerFirst(text: String): String = text.replaceFirstChar { it.lowercase(locale) }

    /** No line breaks inside a value: every space in it becomes a no-break one, as on the web. */
    private fun noBreak(text: String): String = text.replace(' ', '\u00A0')
}
