package com.haelan.android.ui

import com.haelan.android.pages.DayFigure
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodPoint
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint

// From the figures as a page reads them to what the charts draw.

/**
 * What a chart of this figure draws: its weeks where the server sends those, otherwise its days. A
 * week with few days in it has no value, so somebody new has a year without one; then it is the days
 * after all, from the first to the last that has a value.
 */
fun PeriodFigure.points(): List<PeriodPoint> {
    val weeks = weekly ?: return daily
    if (weeks.any { it.value != null }) return weeks
    val first = daily.indexOfFirst { it.value != null }
    return if (first < 0) emptyList() else daily.subList(first, daily.indexOfLast { it.value != null } + 1)
}

/** [zeroBased] is for a figure that is an amount, whose bars start at nothing. */
fun PeriodFigure.chart(title: String, zeroBased: Boolean = false) = ChartData(
    title, metric, unit, precision,
    points().map { ChartPoint(it.from, it.to, it.value, it.usual?.low, it.usual?.high, it.judged, it.standing) },
    average = value, zeroBased,
)

/** The seven days up to a figure's own, for the bars beside it. */
fun DayFigure.week(title: String) = ChartData(
    title, metric, unit, precision,
    strip.map { ChartPoint(it.localDate, it.localDate, it.value, judged = it.judged, standing = it.standing) },
    average = null, zeroBased = true,
)
