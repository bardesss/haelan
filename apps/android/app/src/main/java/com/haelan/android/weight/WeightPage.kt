package com.haelan.android.weight

import com.haelan.android.app.Span
import com.haelan.android.pages.PageKey
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.pages.number
import com.haelan.android.pages.objects
import com.haelan.android.pages.part
import com.haelan.android.pages.periodHeader
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint
import org.json.JSONException
import org.json.JSONObject

/** Which way a weight or a part of it is going, as the server decided. Neither way is good or bad. */
enum class Direction { UP, DOWN, STEADY }

/** One weigh-in: what the scale said, and the smoothed line there. With [restart] the line begins anew. */
data class LinePoint(val date: String, val reading: Double, val line: Double, val restart: Boolean)

/**
 * The weight, or a part of it, over a period. [value] is the smoothed line at its last reading, on
 * [lastDate]; [stale] when that is too long ago to stand for today. [change] is over the period, or
 * from [since] on when the line does not reach its start.
 */
data class BodyFigure(
    val metric: String,
    val unit: String,
    val value: Double,
    val lastDate: String,
    val change: Double?,
    val since: String?,
    val direction: Direction?,
    val fewReadings: Boolean,
    val stale: Boolean,
    val points: List<LinePoint>,
)

/** The last weigh-in, as the scale read it. It can be from before the period. */
data class LastWeighIn(val date: String, val value: Double)

/** A calendar month, "2026-08", and the average of its weigh-ins. */
data class WeightMonth(val month: String, val mean: Double)

/**
 * What `weight/period` answers, core's WeightPeriod (packages/core/src/query/weightPeriod.ts), as far
 * as the app draws it. [measured] is false for somebody whose weight never came in. [months] are of
 * every year, whichever period is asked for.
 */
data class WeightPage(
    val header: PeriodHeader,
    val measured: Boolean,
    val weight: BodyFigure?,
    val last: LastWeighIn?,
    val parts: List<BodyFigure>,
    val months: List<WeightMonth>,
    val excluded: Set<String>,
) {
    /** The weight or the part the server calls [metric]. */
    fun figure(metric: String): BodyFigure? = (listOfNotNull(weight) + parts).firstOrNull { it.metric == metric }

    companion object {
        /** Throws [JSONException] on an answer that is not this one. */
        fun parse(json: String): WeightPage {
            val body = JSONObject(json)
            return WeightPage(
                header = periodHeader(body.getJSONObject("period")),
                measured = body.getBoolean("measured"),
                weight = body.part("weight")?.let(::bodyFigure),
                last = body.part("last")?.let { LastWeighIn(it.getString("localDate"), it.getDouble("value")) },
                parts = body.getJSONArray("parts").objects().map(::bodyFigure),
                months = body.getJSONArray("months").objects().map { WeightMonth(it.getString("month"), it.getDouble("mean")) },
                excluded = body.getJSONArray("readings").objects().filterNot { it.isNull("excludedBy") }.map { it.getString("localDate") }.toSet(),
            )
        }
    }
}

private fun bodyFigure(json: JSONObject) = BodyFigure(
    metric = json.getString("metric"),
    unit = json.getString("unit"),
    value = json.getDouble("value"),
    lastDate = json.getString("lastDate"),
    change = json.number("change"),
    since = if (json.isNull("since")) null else json.getString("since"),
    direction = when (json.optString("direction")) {
        "up" -> Direction.UP
        "down" -> Direction.DOWN
        "steady" -> Direction.STEADY
        else -> null
    },
    fewReadings = json.optString("reason") == "few-readings",
    stale = json.getBoolean("stale"),
    points = json.getJSONArray("points").objects().map {
        LinePoint(it.getString("localDate"), it.getDouble("reading"), it.getDouble("line"), it.getBoolean("restart"))
    },
)

/** The weight over [span] up to [today], the date the server last called today. */
fun weightKey(span: Span, today: String) = PageKey("weight/period?range=${checkNotNull(span.range)}&anchor=$today")

/** The day a [weightKey] was asked for. */
fun todayOf(key: PageKey): String = key.path.substringAfter("anchor=")

/**
 * The readings of [figure] for the large chart, one place each, so there are none for the days
 * between. The line is broken where the server broke it. Never a verdict: no weight is better or worse.
 */
fun chartOf(figure: BodyFigure, title: String) = ChartData(
    title = title,
    metric = figure.wordedAs,
    unit = figure.unit,
    precision = 1,
    points = figure.points.flatMapIndexed { index, point ->
        val reading = ChartPoint(point.date, point.date, point.reading)
        if (point.restart && index > 0) listOf(reading.copy(value = null), reading) else listOf(reading)
    },
    average = null,
    zeroBased = false,
)

/** Every mass reads in kilograms, as the weight does, also one the shared words do not know. */
internal val BodyFigure.wordedAs: String get() = if (unit == "grams") "weight" else metric
