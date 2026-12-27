package com.haelan.android.records

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import java.time.LocalDate

/** A corner of the line, both in shares: [across] from the first best to today, [up] from the first to the best. */
data class Corner(val across: Float, val up: Float)

/** The least the line spans, so that a record of today is not a line of no width. */
private const val LEAST_DAYS = 7L

/**
 * The best so far through time, a step up each time it was beaten and level on to [today]. Better is
 * higher, also where [lower] is the better value.
 */
fun recordSteps(history: List<Mark>, lower: Boolean, today: String): List<Corner> {
    if (history.isEmpty()) return emptyList()
    val days = history.map { LocalDate.parse(it.date).toEpochDay() }
    val end = maxOf(LocalDate.parse(today).toEpochDay(), days.last())
    val start = minOf(days.first(), end - LEAST_DAYS)
    fun across(day: Long) = (day - start).toFloat() / (end - start)
    val low = history.minOf { it.value }
    val high = history.maxOf { it.value }
    fun up(value: Double): Float = if (high == low) 0.5f else ((if (lower) high - value else value - low) / (high - low)).toFloat()
    val corners = history.flatMapIndexed { index, mark ->
        val here = Corner(across(days[index]), up(mark.value))
        if (index == 0) listOf(here) else listOf(Corner(here.across, up(history[index - 1].value)), here)
    }
    return corners + Corner(1f, corners.last().up)
}

/** [recordSteps] as one line, which a screen reader hears as [spoken]. */
@Composable
fun RecordSteps(record: PersonalRecord, today: String, spoken: String, modifier: Modifier = Modifier) {
    val corners = remember(record, today) { recordSteps(record.history, record.fastest, today) }
    val series = colorResource(R.color.chart_series)
    Canvas(modifier.fillMaxWidth().height(72.dp).clearAndSetSemantics { contentDescription = spoken }) {
        val thick = 2.5.dp.toPx()
        val path = Path()
        corners.forEachIndexed { index, corner ->
            val x = thick / 2 + corner.across * (size.width - thick)
            val y = thick / 2 + (1 - corner.up) * (size.height - thick)
            if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        drawPath(path, series, style = Stroke(thick, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}
