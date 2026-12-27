package com.haelan.android.records

import com.haelan.android.R
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.glance.format.Strings
import com.haelan.android.ui.format.FigureText
import com.haelan.android.ui.format.figureText
import com.haelan.android.ui.format.stopwatch
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.util.Locale

/** Every key of [RecordsWords] and its resource. */
internal val RECORDS_STRING_IDS: Map<String, Int> = mapOf(
    "records_newest" to R.string.records_newest,
    "records_new" to R.string.records_new,
    "records_history" to R.string.records_history,
    "records_history_spoken" to R.string.records_history_spoken,
    "records_none" to R.string.records_none,
    "records_days" to R.string.records_days,
    "records_fastest" to R.string.records_fastest,
    "records_all" to R.string.records_all,
    "records_today" to R.string.records_today,
    "records_yesterday" to R.string.records_yesterday,
    "records_two_days_ago" to R.string.records_two_days_ago,
    "records_days_ago" to R.string.records_days_ago,
    "records_months_ago_one" to R.string.records_months_ago_one,
    "records_months_ago_other" to R.string.records_months_ago_other,
    "records_years_ago_one" to R.string.records_years_ago_one,
    "records_years_ago_other" to R.string.records_years_ago_other,
    "records_titled" to R.string.records_titled,
    "records_titled_day" to R.string.records_titled_day,
    "records_metric_steps" to R.string.records_metric_steps,
    "records_metric_distance" to R.string.records_metric_distance,
    "records_metric_floors" to R.string.records_metric_floors,
    "records_metric_active_energy" to R.string.records_metric_active_energy,
    "records_metric_total_calories" to R.string.records_metric_total_calories,
    "records_categories_run" to R.string.records_categories_run,
    "records_categories_ride" to R.string.records_categories_ride,
    "records_categories_walk" to R.string.records_categories_walk,
    "records_categories_swim" to R.string.records_categories_swim,
    "records_categories_strength" to R.string.records_categories_strength,
    "records_categories_cardio" to R.string.records_categories_cardio,
    "records_categories_other" to R.string.records_categories_other,
    "records_sessions_longest" to R.string.records_sessions_longest,
    "records_sessions_furthest" to R.string.records_sessions_furthest,
    "records_sessions_most_climb" to R.string.records_sessions_most_climb,
    "records_sessions_fastest_1k" to R.string.records_sessions_fastest_1k,
    "records_sessions_fastest_mile" to R.string.records_sessions_fastest_mile,
    "records_sessions_fastest_5k" to R.string.records_sessions_fastest_5k,
    "records_sessions_fastest_10k" to R.string.records_sessions_fastest_10k,
    "records_sessions_fastest_half" to R.string.records_sessions_fastest_half,
    "records_sessions_fastest_marathon" to R.string.records_sessions_fastest_marathon,
    "records_sessions_fastest_20k" to R.string.records_sessions_fastest_20k,
    "records_sessions_fastest_40k" to R.string.records_sessions_fastest_40k,
    "records_sessions_fastest_100k" to R.string.records_sessions_fastest_100k,
    "records_distance_1k" to R.string.records_distance_1k,
    "records_distance_mile" to R.string.records_distance_mile,
    "records_distance_5k" to R.string.records_distance_5k,
    "records_distance_10k" to R.string.records_distance_10k,
    "records_distance_half" to R.string.records_distance_half,
    "records_distance_marathon" to R.string.records_distance_marathon,
    "records_distance_20k" to R.string.records_distance_20k,
    "records_distance_40k" to R.string.records_distance_40k,
    "records_distance_100k" to R.string.records_distance_100k,
)

/**
 * The best days, or one [sport]'s records: [rows] with the new ones first, and the [fastest] times
 * apart. [key] is what the page remembers its choice by.
 */
data class RecordGroup(val sport: String?, val name: String, val rows: List<PersonalRecord>, val fastest: List<PersonalRecord>) {
    val key: String get() = sport ?: "days"
}

/** Up to this many days ago is said in days, as on the website. */
private const val MONTH_DAYS = 30L
private const val YEAR_MONTHS = 12L

/**
 * What the Records page says: the website's recordsText.ts, in fewer words. The server picked every
 * record and which of them are new. A figure, a sport or a record this app has no words for is left out.
 * [strings] has the page's own words, [units] those of the shared parts.
 */
class RecordsWords(private val strings: Strings, private val units: Strings, private val locale: Locale) {

    private fun t(key: String, vararg args: Pair<String, String>) = strings.get(key, args.toMap())

    val new: String get() = t("records_new")
    val none: String get() = t("records_none")
    val fastest: String get() = t("records_fastest")
    val all: String get() = t("records_all")

    private fun nameKey(record: PersonalRecord) =
        if (record.sport == null) "records_metric_${record.kind}" else "records_sessions_${record.kind.replace('-', '_')}"

    private fun sportKey(sport: String) = "records_categories_$sport"

    private fun knows(record: PersonalRecord) = strings.has(nameKey(record)) && (record.sport == null || strings.has(sportKey(record.sport)))

    /** What there is to choose from, the days first: only what has a record. */
    fun groups(page: RecordsPage): List<RecordGroup> = page.records.filter(::knows).groupBy { it.sport }.map { (sport, records) ->
        val (fastest, rows) = records.partition { it.fastest }
        RecordGroup(sport, t(if (sport == null) "records_days" else sportKey(sport)), rows.sortedByDescending { it.isNew }, fastest)
    }

    /** The record the page opens with, or null while no record has clearly beaten another. */
    fun newest(page: RecordsPage): PersonalRecord? = page.newest?.takeIf(::knows)

    /** Its name among its own: "Most climb". */
    fun name(record: PersonalRecord): String = t(nameKey(record))

    /** Its name on its own: "Most climb, running", "Steps, best day". */
    fun title(record: PersonalRecord): String =
        if (record.sport == null) t("records_titled_day", "metric" to name(record))
        else t("records_titled", "record" to name(record), "sport" to t(sportKey(record.sport)).lowercase(locale))

    /** The distance of a fastest time: "5 km". */
    fun distance(record: PersonalRecord): String {
        val key = "records_distance_${record.kind.removePrefix("fastest-")}"
        return if (strings.has(key)) t(key) else name(record)
    }

    fun value(record: PersonalRecord): FigureText = value(record, record.value)

    /** [value] as this record prints one, its own or an earlier best. */
    private fun value(record: PersonalRecord, value: Double): FigureText {
        fun figure(metric: String, amount: Double, unit: String) = figureText(metric, amount, unit, 0, units, locale)
        return when {
            record.fastest -> FigureText(stopwatch(value))
            record.sport != null -> when (record.kind) {
                "longest" -> figure("longest", value / 60_000, "minutes")
                "most-climb" -> figure("climb", value, "meters")
                // The website's distanceText: a swim in whole metres, the rest in kilometres from one on.
                else -> if (record.sport == "swim" || value < 1000) figure("climb", value, "meters") else figure("distance", value * 1000, "millimeters")
            }
            // A day under a kilometre reads "0.8 km", as the website has it.
            record.kind == "distance" -> figure("distance", value, "millimeters")
            record.kind == "active_energy" || record.kind == "total_calories" -> figure(record.kind, value, "kcal")
            else -> figure(record.kind, value, "count")
        }
    }

    /** "Aug 25, 2026": a record can be of any year, so each has its own. */
    fun date(date: String): String = GlanceFormat.shortDate(date, locale) + (if (locale.language == "nl") " " else ", ") + date.take(4)

    /** A fastest time to a screen reader, which does not see the card it is in: "Fastest 5 km: 25:38, Aug 31, 2026". */
    fun spoken(record: PersonalRecord): String =
        listOfNotNull("${name(record)}: ${value(record)}", date(record.date), new.takeIf { record.isNew }).joinToString(", ")

    /** "Newest record · 12 days ago", or with its date while [today] is not known. */
    fun newestLabel(record: PersonalRecord, today: String?): String =
        "${t("records_newest")} · ${if (today == null) date(record.date) else ago(record.date, today)}"

    /** How long ago a day was. One after [today], which a flight west can leave, is today. */
    private fun ago(date: String, today: String): String {
        val then = LocalDate.parse(date)
        val now = LocalDate.parse(today)
        val days = ChronoUnit.DAYS.between(then, now)
        val months = ChronoUnit.MONTHS.between(then, now).coerceAtLeast(1)
        return when {
            days <= 0 -> t("records_today")
            days == 1L -> t("records_yesterday")
            days == 2L -> t("records_two_days_ago")
            days <= MONTH_DAYS -> t("records_days_ago", "count" to "$days")
            months < YEAR_MONTHS -> counted("records_months_ago", months)
            else -> counted("records_years_ago", months / YEAR_MONTHS)
        }
    }

    private fun counted(key: String, count: Long) = t(if (count == 1L) "${key}_one" else "${key}_other", "count" to "$count")

    /** What a screen reader hears for the steps: where they began and where they are. */
    fun history(record: PersonalRecord): String {
        val first = record.history.first()
        return t(
            "records_history_spoken",
            "history" to t("records_history", "record" to title(record)),
            "first" to value(record, first.value).toString(), "start" to date(first.date),
            "last" to value(record).toString(), "end" to date(record.date),
        )
    }
}
