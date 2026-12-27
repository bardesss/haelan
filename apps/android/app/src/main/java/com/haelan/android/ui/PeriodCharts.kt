package com.haelan.android.ui

import com.haelan.android.pages.DayFigure
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodPoint
import com.haelan.android.pages.part
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint
import com.haelan.android.ui.geometry.weeksOrDays

// From the figures as a page reads them to what the charts draw.

/** What a chart of this figure draws: its weeks where the server sends those ([weeksOrDays]), otherwise its days. */
fun PeriodFigure.points(): List<ChartPoint> {
    val days = daily.map(::chartPoint)
    return weekly?.let { weeksOrDays(it.map(::chartPoint), days) } ?: days
}

private fun chartPoint(point: PeriodPoint) =
    ChartPoint(point.from, point.to, point.value, point.usual?.low, point.usual?.high, point.judged, point.standing)

/** [zeroBased] is for a figure that is an amount, whose bars start at nothing. */
fun PeriodFigure.chart(title: String, zeroBased: Boolean = false) = ChartData(
    title, metric, unit, precision, points(), average = value, zeroBased,
)

/** The large chart [read] finds in this page. Without a single value to draw it is not there. */
fun <T> PageState<T>.chartPart(read: (T) -> ChartData?): PageState<ChartData> =
    part { page -> read(page)?.takeIf { chart -> chart.points.any { it.value != null } } }

/** The seven days up to a figure's own, for the bars beside it. */
fun DayFigure.week(title: String) = ChartData(
    title, metric, unit, precision,
    strip.map { ChartPoint(it.localDate, it.localDate, it.value, judged = it.judged, standing = it.standing) },
    average = null, zeroBased = true,
)
