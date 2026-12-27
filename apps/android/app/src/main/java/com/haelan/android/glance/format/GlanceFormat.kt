package com.haelan.android.glance.format

import com.haelan.android.glance.GlanceHeartRate
import com.haelan.android.glance.GlanceRecovery
import com.haelan.android.glance.GlanceStepsPace
import com.haelan.android.glance.PaceStanding
import com.haelan.android.glance.RecoveryBand
import com.haelan.android.glance.geometry.SleepDot
import com.haelan.android.glance.geometry.StepsDot
import java.math.RoundingMode
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.roundToLong

// The dates, times and numbers every page of the app writes, and the glance's sentences that the
// dashboard and the calendar say, worded the way the web words them. The verdicts are the payload's
// (the pace's `standing`, the recovery `band`); nothing here compares a value with a band, it only
// picks the sentence the server's verdict names.

/**
 * Where the sentences come from: Android resources on a phone, a map of the web's en and nl text in
 * a test. Keys are the web's key path in snake case under the same prefix (`glance.pace.ahead` is
 * `glance_pace_ahead`, `recoveryIndex.band.low` is `recovery_index_band_low`), so a key here and
 * its resource name are one name. Placeholders stay the web's own named `{{low}}`, filled by [fill],
 * so a translation can put them in any order and the text is copied from the web JSON verbatim.
 */
interface Strings {
    /** Whether there is a text for [key]; [get] fails on a key without one. */
    fun has(key: String): Boolean

    fun get(key: String, args: Map<String, String>): String

    companion object {
        /** The web's `{{name}}` placeholders filled from [args]; a name not in the text is ignored. */
        fun fill(template: String, args: Map<String, String>): String =
            args.entries.fold(template) { text, (name, value) -> text.replace("{{$name}}", value) }
    }
}

/**
 * The locale- and zone-only formatters, the web's format.ts and glanceText.ts helpers that take no
 * sentence. Dates are the payload's local dates read as calendar days (no zone can move one), and
 * instants are read in the person's zone, never the phone's: two people looking at one glance from
 * two zones read the same clock times the web would show each of them.
 */
object GlanceFormat {

    /**
     * Minutes as "6h 36m", the minutes always two digits: the web's formatDuration. Dutch writes the
     * hour as "u" (for "uur"), "6u 36m", as the web's hourUnit does; minutes are "m" in both.
     */
    fun duration(minutes: Double, locale: Locale): String {
        val total = Math.round(minutes)
        val hour = if (locale.language == "nl") "u" else "h"
        return "${Math.floorDiv(total, 60L)}$hour ${Math.floorMod(total, 60L).toString().padStart(2, '0')}m"
    }

    /**
     * Minutes from local midnight as a 24-hour "HH:mm", wrapped into one day: a bed time of -20 (the
     * bed-time convention's 23:40) reads 23:40. The web's formatClock.
     */
    fun clock(minutesPastMidnight: Double): String {
        val total = Math.floorMod(Math.round(minutesPastMidnight), 1440L)
        return "${(total / 60).toString().padStart(2, '0')}:${(total % 60).toString().padStart(2, '0')}"
    }

    /**
     * An instant as a 24-hour "HH:mm" in the person's [zone]: the web's formatTimeOfDay, which forces
     * a 24-hour clock in every language so an as-of time never reads as a different kind of fact
     * beside a bed time.
     */
    fun clock(atMs: Long, zone: ZoneId): String =
        DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT).withZone(zone).format(Instant.ofEpochMilli(atMs))

    /**
     * A number grouped the locale's way (1,827 in English, 1.827 in Dutch) with exactly [precision]
     * decimals, half rounded away from zero as the web's toLocaleString does; NumberFormat's own
     * default is half-even, which would print 12.5 as 12 where the web prints 13.
     */
    fun number(value: Double, locale: Locale, precision: Int = 0): String {
        val format = NumberFormat.getNumberInstance(locale)
        format.minimumFractionDigits = precision
        format.maximumFractionDigits = precision
        format.isGroupingUsed = true
        format.roundingMode = RoundingMode.HALF_UP
        return format.format(value)
    }

    /** A local date as the page's long date: "Wednesday, September 23", "woensdag 23 september". */
    fun longDate(localDate: String, locale: Locale): String = date(localDate, patterns(locale).long, locale)

    /** A local date as a "night of" clause reads it, month and day alone: "Sep 5", "5 sep". */
    fun shortDate(localDate: String, locale: Locale): String = date(localDate, patterns(locale).monthDay, locale)

    /**
     * A past day's title: the long date, or on a phone the short one ("Tue, Sep 22", "di 22 sep"),
     * the web's formatHeaderDate.
     */
    fun headerDate(localDate: String, locale: Locale, short: Boolean): String =
        if (short) date(localDate, patterns(locale).short, locale) else longDate(localDate, locale)

    /**
     * The calendar's month title for [month] (YYYY-MM): "September 2026", "september 2026", Intl's
     * long month and numeric year. The stand-alone month form, as Intl uses for a month with no day.
     */
    fun monthTitle(month: String, locale: Locale): String =
        render("LLLL y", YearMonth.parse(month).atDay(1), names(locale))

    /** The month a chart of a year starts or ends in: "Sep 2026", "sep 2026". */
    fun monthYear(localDate: String, locale: Locale): String = date(localDate, "MMM y", locale)

    /**
     * The calendar's column heads, Monday first: the short weekday's first two letters ("Mo",
     * "ma") as the web slices them, and the full name a screen reader hears.
     */
    fun weekdays(locale: Locale): List<Pair<String, String>> {
        val n = names(locale)
        return n.shortWeekdays.zip(n.weekdays).map { (short, full) -> short.take(2) to full }
    }

    /** The month and weekday names, Monday and January first. */
    private class Names(
        val months: List<String>,
        val shortMonths: List<String>,
        val weekdays: List<String>,
        val shortWeekdays: List<String>,
    )

    // The names as the web's Intl writes them, written out rather than taken from the platform:
    // Android's ICU moves with the OS version (Android 8 to 11 write the Dutch short month "sep.",
    // where current CLDR and the JDK the tests run on write "sep"), so the phone would print a
    // different date than the web, and than its own tests, depending on which Android it runs.
    private val ENGLISH_NAMES = Names(
        months = listOf(
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December",
        ),
        shortMonths = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"),
        weekdays = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"),
        shortWeekdays = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"),
    )
    private val DUTCH_NAMES = Names(
        months = listOf(
            "januari", "februari", "maart", "april", "mei", "juni",
            "juli", "augustus", "september", "oktober", "november", "december",
        ),
        shortMonths = listOf("jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"),
        weekdays = listOf("maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag", "zondag"),
        shortWeekdays = listOf("ma", "di", "wo", "do", "vr", "za", "zo"),
    )

    private fun names(locale: Locale): Names = if (locale.language == "nl") DUTCH_NAMES else ENGLISH_NAMES

    /**
     * [pattern] written for [date] from [names]: the few pattern letters the dates here use (`EEEE`
     * and `EEE` a weekday, `MMMM`/`LLLL` and `MMM` a month, `d` the day, `y` the year), everything
     * else as it stands. Four letters is the full name, fewer the short one.
     */
    private fun render(pattern: String, date: LocalDate, names: Names): String {
        val out = StringBuilder()
        var i = 0
        while (i < pattern.length) {
            val letter = pattern[i]
            var end = i
            while (end < pattern.length && pattern[end] == letter) end++
            val full = end - i >= 4
            when (letter) {
                'E' -> out.append((if (full) names.weekdays else names.shortWeekdays)[date.dayOfWeek.value - 1])
                'M', 'L' -> out.append((if (full) names.months else names.shortMonths)[date.monthValue - 1])
                'd' -> out.append(date.dayOfMonth)
                'y' -> out.append(date.year)
                else -> out.append(pattern, i, end)
            }
            i = end
        }
        return out.toString()
    }

    private class Patterns(
        val long: String,
        val short: String,
        val monthDay: String,
    )

    // What Intl writes for the web's option sets, per language: the JVM has no skeleton formatter
    // (Android's getBestDateTimePattern is not on it), so the two languages the app speaks are
    // written out, English the fallback. The names inside ("Sep", "sep", "za") are [names]'.
    private val ENGLISH = Patterns(
        long = "EEEE, MMMM d",
        short = "EEE, MMM d",
        monthDay = "MMM d",
    )
    private val DUTCH = Patterns(
        long = "EEEE d MMMM",
        short = "EEE d MMM",
        monthDay = "d MMM",
    )

    private fun patterns(locale: Locale): Patterns = if (locale.language == "nl") DUTCH else ENGLISH

    private fun date(localDate: String, pattern: String, locale: Locale): String =
        render(pattern, LocalDate.parse(localDate), names(locale))
}

/** Today against the usual pace: "Ahead of your usual pace" and "usual by 11:40 is between 4,000 and 7,000". */
data class PaceLine(val standing: PaceStanding, val word: String, val usualBy: String)

/**
 * The glance's sentences, in one language and one zone. A phone builds one from its
 * resources, the person's timezone and the app's locale; a test builds one from the web's en or nl
 * text, so it asserts the whole sentence in both languages.
 */
class GlanceWords(
    private val strings: Strings,
    private val locale: Locale,
    private val zone: ZoneId,
) {

    private fun t(key: String, vararg args: Pair<String, String>): String = strings.get(key, args.toMap())

    /**
     * Today's pace in words, or null on no pace or no verdict yet (the band can arrive before the
     * server will judge, under 5% of the usual day). The usual is the range the verdict was given
     * against, formatted as steps are, or one count when both its ends read the same.
     */
    fun paceLine(pace: GlanceStepsPace?): PaceLine? {
        val standing = pace?.standing ?: return null
        val time = "time" to GlanceFormat.clock(pace.atMs, zone)
        val low = GlanceFormat.number(pace.low, locale)
        val high = GlanceFormat.number(pace.high, locale)
        return PaceLine(
            standing = standing,
            word = t("glance_pace_${standing.name.lowercase()}"),
            usualBy = if (low == high) t("glance_pace_usual_by", time, "value" to low)
            else t("glance_pace_usual_between", time, "low" to low, "high" to high),
        )
    }

    /**
     * The line over a glance the instance could not confirm: "Shown from 07:42, not reachable", the
     * time it was last confirmed, read in the person's zone. Confirmed on another day than [nowMs]'s
     * it names that day too ("Shown from Sun, Sep 27 23:10"), so last night's glance, which calls
     * its day today, is plainly not this morning's.
     */
    fun offlineLine(fetchedAtMs: Long, nowMs: Long): String {
        val time = GlanceFormat.clock(fetchedAtMs, zone)
        val fetchedOn = Instant.ofEpochMilli(fetchedAtMs).atZone(zone).toLocalDate()
        if (fetchedOn == Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()) return t("glance_offline", "time" to time)
        return t("glance_offline_day", "date" to GlanceFormat.headerDate(fetchedOn.toString(), locale, short = true), "time" to time)
    }

    /**
     * A calendar day as a screen reader hears it: its long date and both verdicts in words, or "no
     * data" for a grey day ([sleep] and [steps] null), the web's dayName.
     */
    fun calendarDay(localDate: String, sleep: SleepDot?, steps: StepsDot?): String {
        val date = GlanceFormat.longDate(localDate, locale)
        if (sleep == null || steps == null) return t("glance_calendar_no_data", "date" to date)
        val sleepKey = when (sleep) {
            SleepDot.WITHIN -> "within"
            SleepDot.OUTSIDE -> "outside"
            SleepDot.NOT_JUDGED -> "none"
        }
        val stepsKey = when (steps) {
            StepsDot.REACHED -> "reached"
            StepsDot.BELOW -> "below"
            StepsDot.NOT_JUDGED -> "none"
        }
        return t(
            "glance_calendar_day",
            "date" to date,
            "sleep" to t("glance_calendar_spoken_sleep_$sleepKey"),
            "steps" to t("glance_calendar_spoken_steps_$stepsKey"),
        )
    }

    /** The recovery band in words, or null on an unscored day. */
    fun bandWords(band: RecoveryBand?): String? = band?.let { t("recovery_index_band_${it.name.lowercase()}") }

    /** The index ring's description: "Recovery index 64, Around your usual", or that it went unscored. */
    fun ringDescription(recovery: GlanceRecovery): String {
        val score = recovery.index.value ?: return t("glance_recovery_score_unscored")
        return listOfNotNull("${t("glance_recovery_index")} ${score.roundToLong()}", bandWords(recovery.band)).joinToString(", ")
    }

    /**
     * The heart rate trace's description: its name and what it is current to, "that day" on a
     * finished day, else the time of the last reading, else "today".
     */
    fun traceDescription(heartRate: GlanceHeartRate, finished: Boolean): String {
        val asOfMs = heartRate.asOfMs
        val asOf = when {
            finished -> t("glance_as_of_that_day")
            asOfMs != null -> t("glance_as_of_time", "time" to GlanceFormat.clock(asOfMs, zone))
            else -> t("glance_as_of_today")
        }
        return "${t(if (finished) "glance_today_heart_rate_chart_that_day" else "glance_today_heart_rate_chart")}, $asOf"
    }
}
