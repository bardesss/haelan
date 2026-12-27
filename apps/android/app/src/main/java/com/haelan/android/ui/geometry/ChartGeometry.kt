package com.haelan.android.ui.geometry

import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.ui.format.FigureText
import kotlin.math.abs

/**
 * One day or one week of a chart: its first and last date, equal for a day. [low] and [high] are its
 * usual range, both null when there is none to draw. [judged] and [standing] are the server's verdict.
 * [figure] is how it reads when its value alone does not say it: "2 of 5".
 */
data class ChartPoint(
    val from: String,
    val to: String,
    val value: Double?,
    val low: Double? = null,
    val high: Double? = null,
    val judged: GlanceJudgement? = null,
    val standing: GlanceStanding? = null,
    val figure: FigureText? = null,
)

/**
 * A figure over time. [metric], [unit] and [precision] are what the server calls it, and what its
 * readings are worded by. [average] is the server's too. [zeroBased] is for a figure that is an
 * amount, whose bars start at nothing.
 */
data class ChartData(
    val title: String,
    val metric: String,
    val unit: String,
    val precision: Int,
    val points: List<ChartPoint>,
    val average: Double?,
    val zeroBased: Boolean,
)

/** One bar of parts on top of each other, the first at the bottom. */
data class StackedPoint(val from: String, val to: String, val parts: List<Double?>)

/**
 * What a chart of weeks draws. A week has a value only when most of its days have one, so somebody
 * who has just begun has none at all: then it is [days], from the first with a value to the last.
 */
fun weeksOrDays(weeks: List<ChartPoint>, days: List<ChartPoint>): List<ChartPoint> {
    val first = days.indexOfFirst { it.value != null }
    if (first < 0 || weeks.any { it.value != null }) return weeks
    return days.subList(first, days.indexOfLast { it.value != null } + 1)
}

/** The values at the bottom and the top of a chart. */
data class ChartScale(val min: Double, val max: Double) {
    /** 0 at the bottom, 1 at the top. */
    fun at(value: Double): Float = ((value - min) / (max - min)).toFloat()
}

/** The room over and under a line, as a share of what it spans. */
private const val AIR = 0.08

/** The scale that holds every value and every usual range, or null when no point has a value. */
fun chartScale(points: List<ChartPoint>, zeroBased: Boolean): ChartScale? {
    val values = points.mapNotNull { it.value }
    if (values.isEmpty()) return null
    val all = values + bands(points).flatMap { listOf(it.low, it.high) }
    val low = all.min()
    val high = all.max()
    if (zeroBased) {
        val bottom = minOf(0.0, low)
        val top = maxOf(0.0, high)
        return ChartScale(bottom, if (top > bottom) top else 1.0)
    }
    val air = if (high > low) (high - low) * AIR else maxOf(abs(high) * AIR, 1.0)
    return ChartScale(low - air, high + air)
}

/** The middle of point [index]'s column. Bars, lines, dates and a finger all go by these columns. */
fun columnMiddle(index: Int, count: Int, width: Float): Float = (index + 0.5f) * width / count

/** The point nearest to [x], of those that have a value; the earlier of two at the same distance. */
fun nearestPoint(points: List<ChartPoint>, x: Float, width: Float): Int? {
    if (width <= 0f) return null
    return points.indices
        .filter { points[it].value != null }
        .minByOrNull { abs(columnMiddle(it, points.size, width) - x) }
}

/**
 * The point to go to from [current] when a screen reader asks for [target]: the first one with a
 * value at or past it, so one step always crosses a gap instead of coming back from it.
 */
fun stepTo(points: List<ChartPoint>, current: Int, target: Int): Int {
    val range = if (target >= current) target..points.lastIndex else target downTo 0
    return range.firstOrNull { points.getOrNull(it)?.value != null } ?: current
}

/** A usual range that is the same from point [first] to point [last]. */
data class ChartBand(val first: Int, val last: Int, val low: Double, val high: Double)

/** The usual ranges to shade, neighbours with the same one as a single area. */
fun bands(points: List<ChartPoint>): List<ChartBand> = buildList {
    points.forEachIndexed { index, point ->
        val low = point.low ?: return@forEachIndexed
        val high = point.high ?: return@forEachIndexed
        val before = lastOrNull()
        if (before != null && before.last == index - 1 && before.low == low && before.high == high) {
            this[lastIndex] = before.copy(last = index)
        } else {
            add(ChartBand(index, index, low, high))
        }
    }
}

/** The points a line joins: one list for each stretch without a gap. */
fun lineRuns(points: List<ChartPoint>): List<List<Int>> = buildList<MutableList<Int>> {
    points.forEachIndexed { index, point ->
        if (point.value == null) return@forEachIndexed
        val run = lastOrNull()
        if (run != null && run.last() == index - 1) run.add(index) else add(mutableListOf(index))
    }
}

/** The tallest bar of [points], or null when none has anything in it. */
fun stackTop(points: List<StackedPoint>): Double? =
    points.maxOfOrNull { point -> point.parts.sumOf { it ?: 0.0 } }?.takeIf { it > 0 }

/** Where each part of a bar starts and ends, 0 to 1 of a chart [top] tall; null for a part that is not there. */
fun stack(parts: List<Double?>, top: Double): List<ClosedFloatingPointRange<Float>?> {
    var under = 0.0
    return parts.map { part ->
        if (part == null || part <= 0) return@map null
        val start = under
        under += part
        (start / top).toFloat()..(under / top).toFloat()
    }
}
