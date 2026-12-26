package com.haelan.android.ui

import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodPoint
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint

/**
 * A period's figure as a chart: its weeks where the server sent them, otherwise its days. A week
 * with too few days has no value, so somebody's first days would be an empty year: then the days
 * are drawn, from the first with a value to the last.
 */
fun PeriodFigure.chart(title: String, zeroBased: Boolean): ChartData {
    val weeks = weekly
    val points = when {
        weeks == null -> daily
        weeks.any { it.value != null } -> weeks
        else -> daily.dropWhile { it.value == null }.dropLastWhile { it.value == null }
    }
    return ChartData(title, metric, unit, precision, points.map(::chartPoint), average = value, zeroBased)
}

private fun chartPoint(point: PeriodPoint) =
    ChartPoint(point.from, point.to, point.value, point.usual?.low, point.usual?.high, point.judged, point.standing)
