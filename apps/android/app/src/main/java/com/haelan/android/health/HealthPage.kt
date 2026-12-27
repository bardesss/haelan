package com.haelan.android.health

import com.haelan.android.app.Span
import com.haelan.android.pages.DayFigure
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.pages.dayFigure
import com.haelan.android.pages.judged
import com.haelan.android.pages.number
import com.haelan.android.pages.objects
import com.haelan.android.pages.part
import com.haelan.android.pages.periodFigure
import com.haelan.android.pages.periodHeader
import com.haelan.android.pages.standing
import org.json.JSONException
import org.json.JSONObject
import java.time.ZoneOffset

/** Where the figures of a period of health come from; every chart opened from this page names it. */
const val HEALTH_PERIOD = "health/period"

/** The figure of a period that is the count itself, a day at a time. */
const val OUTSIDE = "vitals_outside"

/** The day [end], or the [span] that ends on it. The date is the server's, never the phone's. */
fun healthKey(span: Span, end: String): PageKey =
    if (span == Span.DAY) PageKey("health/day/$end") else PageKey("$HEALTH_PERIOD?range=${span.range}&anchor=$end")

/** How many vitals are outside their usual, of how many could be compared. */
data class Outside(val outside: Int, val of: Int)

/** Why there is no count. */
enum class NoCount { TOO_FEW_DAYS, THIN_USUAL }

enum class EventKind { ECG, RHYTHM }

/**
 * An ECG or a rhythm alert as the device recorded it. [result] is the ECG's, a word of the server's.
 * The offsets are those it was recorded under: abroad it keeps its own clock.
 */
data class HealthEvent(
    val kind: EventKind,
    val date: String,
    val startMs: Long,
    val startOffset: ZoneOffset,
    val endMs: Long?,
    val endOffset: ZoneOffset?,
    val result: String?,
)

/** The latest of a reading that is taken by hand. Never judged. */
data class LatestReading(val metric: String, val date: String, val value: Double, val unit: String, val precision: Int)

/** What was recorded beside the vitals, the newest of each kind. None of it is in the count. */
data class Latest(val ecg: HealthEvent?, val rhythm: HealthEvent?, val glucose: LatestReading?, val bodyTemperature: LatestReading?) {
    val events: List<HealthEvent> get() = listOfNotNull(ecg, rhythm)
    val readings: List<LatestReading> get() = listOfNotNull(glucose, bodyTemperature)
    val isNothing: Boolean get() = events.isEmpty() && readings.isEmpty()
}

/** One day (`health/day/:date`, HealthDay in packages/core). */
data class HealthDay(
    val date: String,
    val count: Outside?,
    val noCount: NoCount?,
    /** Those the day has, in the server's order: the ones outside their usual come first. */
    val vitals: List<DayFigure>,
    /** How far the skin temperature is from its usual, as the server works it out. */
    val skinDifference: Double?,
    val latest: Latest,
) {
    val isNothing: Boolean get() = vitals.isEmpty() && latest.isNothing

    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): HealthDay {
            val body = JSONObject(json)
            val latest = body.getJSONObject("latest")
            val summary = body.getJSONObject("summary")
            return HealthDay(
                date = body.getString("localDate"),
                count = count(summary),
                noCount = noCount(summary),
                vitals = body.getJSONArray("vitals").objects().map(::dayFigure).filter { it.value != null },
                skinDifference = body.number("skinTemperatureDeviation"),
                latest = Latest(
                    ecg = latest.part("ecg")?.let(::event),
                    rhythm = latest.part("rhythm")?.let(::event),
                    glucose = latest.part("bloodGlucose")?.let { reading("blood_glucose", it, it) },
                    bodyTemperature = latest.part("bodyTemperature")?.let { reading("core_body_temperature", it, it) },
                ),
            )
        }
    }
}

/** More than a day (`health/period`, HealthPeriod in packages/core). */
data class HealthPeriod(
    val header: PeriodHeader,
    /** Of the averages over the period, against those of earlier periods. */
    val count: Outside?,
    val noCount: NoCount?,
    /** The count day by day; its value is the average a day. */
    val perDay: PeriodFigure,
    /** In the server's order. A day reads as the rate of breathing that day counts, whichever of the two that is. */
    val vitals: List<PeriodFigure>,
    val skinDifference: Double?,
    val latest: Latest,
    /** Whether a day reads as another rate of breathing than its row's average is of. */
    val mixedBreathing: Boolean = false,
    /** The count of each day that has one, by its date. */
    val counts: Map<String, Outside> = emptyMap(),
) {
    val isNothing: Boolean get() = vitals.isEmpty() && latest.isNothing

    /** The figure called [metric]. A day can list the other rate of breathing than the one its week shows. */
    fun figure(metric: String): PeriodFigure? = when (metric) {
        OUTSIDE -> perDay
        else -> vitals.firstOrNull { it.metric == metric } ?: vitals.firstOrNull { metric in BREATHING && it.metric in BREATHING }
    }

    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): HealthPeriod {
            val body = JSONObject(json)
            val summary = body.getJSONObject("summary")
            val events = body.getJSONArray("events").objects().mapNotNull(::event)
            val other = body.getJSONArray("other").objects().associateBy { it.getString("metric") }
            fun latest(metric: String) = other[metric]?.let { reading(metric, it, it.getJSONObject("latest")) }
            // Only a day that counts another rate of breathing than its row shows says so, or that it counts none.
            val counted = body.getJSONArray("days").objects().filter { it.has("breathing") }.associate { it.getString("localDate") to it.part("breathing") }
            val vitals = body.getJSONArray("vitals").objects().map(::periodFigure).filter { it.value != null }
            return HealthPeriod(
                header = periodHeader(body.getJSONObject("period")),
                count = count(summary),
                noCount = noCount(summary),
                perDay = periodFigure(body.getJSONObject("hero")),
                vitals = vitals.map { if (it.metric in BREATHING) it.asCounted(counted) else it },
                // Absent from a server of before this page.
                skinDifference = body.number("skinTemperatureDeviation"),
                latest = Latest(
                    // The newest comes first.
                    ecg = events.firstOrNull { it.kind == EventKind.ECG },
                    rhythm = events.firstOrNull { it.kind == EventKind.RHYTHM },
                    glucose = latest("blood_glucose"),
                    bodyTemperature = latest("core_body_temperature"),
                ),
                // A row drawn by its weeks has no days in it, and the counted days beside it say nothing about its average.
                mixedBreathing = vitals.any { row -> row.metric in BREATHING && row.daily.any { it.from in counted } },
                counts = body.getJSONArray("days").objects().mapNotNull { day -> count(day)?.let { day.getString("localDate") to it } }.toMap(),
            )
        }
    }
}

/** The daily rate of breathing and the one asleep: a day counts one of them. */
internal val BREATHING = setOf("respiratory_rate", "sleep_respiratory_rate")

/** The same figure with the rate each of [days] counts in place of its row's, so a day never reads as another than its count is of. */
private fun PeriodFigure.asCounted(days: Map<String, JSONObject?>): PeriodFigure = copy(
    daily = daily.map { point ->
        if (point.from !in days) return@map point
        val breathing = days[point.from]
        point.copy(
            value = breathing?.number("value"),
            // That rate has a usual of its own, which the answer does not carry.
            usual = null,
            standing = breathing?.let { standing(it) },
            judged = breathing?.let { judged(it) },
        )
    },
)

private fun count(summary: JSONObject): Outside? = Outside(summary.getInt("outside"), summary.getInt("of")).takeIf { it.of > 0 }

private fun noCount(summary: JSONObject): NoCount? = when (if (summary.isNull("reason")) null else summary.getString("reason")) {
    "too-few-days" -> NoCount.TOO_FEW_DAYS
    "thin-usual" -> NoCount.THIN_USUAL
    else -> null
}

/** Null for a kind of event the app does not know. */
private fun event(json: JSONObject): HealthEvent? {
    val kind = when (json.getString("kind")) {
        "ecg" -> EventKind.ECG
        "irregular_rhythm" -> EventKind.RHYTHM
        else -> return null
    }
    fun offset(key: String) = ZoneOffset.ofTotalSeconds(json.getInt(key) * 60)
    val ended = !json.isNull("endedAtMs") && !json.isNull("endedAtOffsetMinutes")
    return HealthEvent(
        kind = kind,
        date = json.getString("localDate"),
        startMs = json.getLong("startedAtMs"),
        startOffset = offset("startedAtOffsetMinutes"),
        endMs = if (ended) json.getLong("endedAtMs") else null,
        endOffset = if (ended) offset("endedAtOffsetMinutes") else null,
        result = if (json.isNull("result")) null else json.getString("result"),
    )
}

private fun reading(metric: String, of: JSONObject, latest: JSONObject) =
    LatestReading(metric, latest.getString("localDate"), latest.getDouble("value"), of.getString("unit"), of.getInt("precision"))
