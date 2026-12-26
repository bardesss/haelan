package com.haelan.android.weight

import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit
import kotlin.math.ceil
import kotlin.math.floor

/** A value on a day. */
data class DayValue(val date: String, val value: Double)

/**
 * What the chart on the page draws between [from] and [to]: weigh-ins as [circles] and the smoothed
 * weight as [lines], one for each stretch that belongs together. A month on its own is one of the [dots].
 */
data class WeightChart(
    val from: String,
    val to: String,
    val circles: List<DayValue>,
    val lines: List<List<DayValue>>,
    val dots: List<DayValue> = emptyList(),
    /** Whether each value is a month's average, on its 15th, and not a day's. */
    val months: Boolean = false,
) {
    val values: List<DayValue> get() = circles + dots + lines.flatten()
}

/** The chart over a period, or over every month of [page] with [all]. Null without anything to draw. */
fun weightChart(page: WeightPage, all: Boolean): WeightChart? =
    when {
        // Everything somebody weighed within one month is a chart of days: one month alone is only a dot.
        all && page.months.size > 1 -> monthChart(page.months)
        else -> weighInChart(page) ?: if (all && page.months.isNotEmpty()) monthChart(page.months) else null
    }

private fun weighInChart(page: WeightPage): WeightChart? {
    val points = page.weight?.points.orEmpty()
    if (points.isEmpty()) return null
    // Somebody who began within this period sees the days since then, and no empty year before them.
    val began = page.months.firstOrNull()?.month == points.first().date.take(7)
    return WeightChart(
        from = if (began) points.first().date else page.header.from,
        to = page.header.to,
        circles = points.filterNot { it.date in page.excluded }.map { DayValue(it.date, it.reading) },
        lines = runs(points) { _, next -> next.restart }.filter { it.size > 1 }.map { run -> run.map { DayValue(it.date, it.line) } },
    )
}

private fun monthChart(months: List<WeightMonth>): WeightChart {
    val runs = runs(months) { before, next -> YearMonth.parse(before.month).plusMonths(1) != YearMonth.parse(next.month) }
        .map { run -> run.map { DayValue("${it.month}-15", it.mean) } }
    return WeightChart(
        from = "${months.first().month}-15", to = "${months.last().month}-15",
        circles = emptyList(), lines = runs.filter { it.size > 1 }, dots = runs.filter { it.size == 1 }.flatten(), months = true,
    )
}

/** [items] in stretches, a new one wherever [breaks] says so between two neighbours. */
private fun <T> runs(items: List<T>, breaks: (T, T) -> Boolean): List<List<T>> = buildList<MutableList<T>> {
    for (item in items) {
        val run = lastOrNull()
        if (run == null || breaks(run.last(), item)) add(mutableListOf(item)) else run.add(item)
    }
}

/** Where [date] is between [from] and [to], 0 to 1; in the middle when those are one day. */
fun dayAt(date: String, from: String, to: String): Float {
    val whole = ChronoUnit.DAYS.between(LocalDate.parse(from), LocalDate.parse(to))
    if (whole <= 0) return 0.5f
    return ChronoUnit.DAYS.between(LocalDate.parse(from), LocalDate.parse(date)).toFloat() / whole
}

/** The lines across a chart, in kilograms, the lowest and the highest at its edges. [decimals] is what their numbers need. */
data class WeightAxis(val ticks: List<Double>, val decimals: Int) {
    /** 0 at the lowest line, 1 at the highest. */
    fun at(value: Double): Float = ((value - ticks.first()) / (ticks.last() - ticks.first())).toFloat()
}

private val STEPS = listOf(1L, 2L, 5L)
private const val INTERVALS = 3
private const val LEAST = 10.0

/**
 * The website's weightAxis (apps/web/src/charts/WeightChart.tsx) with fewer lines: at least 1 kg, so
 * a constant weight is a line in the middle, and never a step under the 0.1 a number prints.
 */
fun weightAxis(kilograms: List<Double>): WeightAxis {
    // In tenths, so the lines are whole numbers and none is a rounding away from its place.
    var low = kilograms.min() * 10
    var high = kilograms.max() * 10
    if (high - low < LEAST) {
        val middle = (low + high) / 2
        low = middle - LEAST / 2
        high = middle + LEAST / 2
    }
    var scale = 1L
    while (true) {
        for (step in STEPS) {
            val interval = step * scale
            val first = floor(low / interval).toLong()
            val last = ceil(high / interval).toLong()
            if (last - first <= INTERVALS) {
                val tenths = (first..last).map { it * interval }
                return WeightAxis(tenths.map { it / 10.0 }, if (tenths.all { it % 10 == 0L }) 0 else 1)
            }
        }
        scale *= 10
    }
}
