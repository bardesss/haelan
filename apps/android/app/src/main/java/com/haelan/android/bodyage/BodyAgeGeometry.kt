package com.haelan.android.bodyage

import com.haelan.android.ui.geometry.ChartPoint
import com.haelan.android.ui.geometry.ChartScale
import com.haelan.android.ui.geometry.chartScale
import java.time.YearMonth
import java.time.temporal.ChronoUnit
import kotlin.math.abs

/** One month of the chart; without ages when the server had no body age then. */
data class AgeSlot(val date: String, val bodyAge: Double?, val calendarAge: Double?)

/** The body age by month beside the calendar age, on one [scale]. */
data class AgeChart(val slots: List<AgeSlot>, val scale: ChartScale)

/** From the month a year before the last one up to that last one. */
private const val YEAR = 12L

/**
 * The last year of [months], a place for every month, so one without a body age is a gap and not a
 * line across it. Null with fewer than two months: one alone is the figure above the chart.
 */
fun ageChart(months: List<MonthAge>): AgeChart? {
    val last = YearMonth.parse((months.lastOrNull() ?: return null).month)
    val shown = months.associateBy { YearMonth.parse(it.month) }.filterKeys { it >= last.minusMonths(YEAR) }
    if (shown.size < 2) return null
    val first = shown.keys.min()
    val slots = (0..ChronoUnit.MONTHS.between(first, last)).map { step ->
        val month = first.plusMonths(step)
        val age = shown[month]
        AgeSlot(age?.endDate ?: month.atEndOfMonth().toString(), age?.bodyAge, age?.calendarAge)
    }
    val ages = slots.flatMap { listOf(it.bodyAge, it.calendarAge) }.map { ChartPoint("", "", it) }
    return AgeChart(slots, checkNotNull(chartScale(ages, zeroBased = false)))
}

/** Bars never fill their half for less than this many years. */
private const val LEAST_YEARS = 1.0

/**
 * How much of its half each factor's bar fills, 0 to 1: one scale for all of them, so twice the
 * years is twice as long, and the largest fills its half.
 */
fun barShares(factors: List<Factor>): List<Float> {
    val most = maxOf(LEAST_YEARS, factors.maxOfOrNull { abs(it.years) } ?: 0.0)
    return factors.map { (abs(it.years) / most).toFloat() }
}
