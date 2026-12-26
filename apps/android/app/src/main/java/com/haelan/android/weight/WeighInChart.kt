package com.haelan.android.weight

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.glance.format.GlanceFormat
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint
import com.haelan.android.ui.rememberPartText

/** The first and the last date under a [WeighInChart], which says them itself. A single day stands in the middle, as its circle does. */
@Composable
fun WeighInDates(chart: WeightChart, modifier: Modifier = Modifier) {
    val dates = rememberPartText().chart.ends(chart.from, chart.to, chart.months)
    Row(
        modifier.fillMaxWidth().padding(top = dimensionResource(R.dimen.space_1)).clearAndSetSemantics {},
        if (dates.size == 1) Arrangement.Center else Arrangement.SpaceBetween,
    ) {
        dates.forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = colorResource(R.color.text_faint)) }
    }
}

/** From this many weigh-ins on they are closer together than a circle is wide. */
private const val MANY_CIRCLES = 40
private const val GRAMS = 1000

/**
 * Every weigh-in as an open circle where its day is, with the smoothed weight as a line through them.
 * In one colour: no weight is better or worse than another. [title] is what a screen reader hears first.
 */
@Composable
fun WeighInChart(chart: WeightChart, title: String, modifier: Modifier = Modifier) {
    if (chart.values.isEmpty()) return
    val axis = remember(chart) { weightAxis(chart.values.map { it.value / GRAMS }) }
    val text = rememberPartText()
    val measurer = rememberTextMeasurer()
    val style = MaterialTheme.typography.bodySmall.copy(color = colorResource(R.color.text_faint))
    val numbers = axis.ticks.map { measurer.measure(GlanceFormat.number(it, text.locale, axis.decimals), style) }
    val grid = colorResource(R.color.border_subtle)
    val circle = colorResource(R.color.text_muted)
    val series = colorResource(R.color.chart_series)
    val spoken = remember(chart, title, text) {
        val points = chart.circles.ifEmpty { chart.values }.map { ChartPoint(it.date, it.date, it.value) }.sortedBy { it.from }
        text.chart.spoken(ChartData(title, "weight", "grams", 1, points, average = null, zeroBased = false), chart.months)
    }

    Canvas(modifier.fillMaxWidth().height(170.dp).clearAndSetSemantics { contentDescription = spoken }) {
        val round = (if (chart.circles.size > MANY_CIRCLES) 2.5.dp else 4.dp).toPx()
        val thin = 1.5.dp.toPx()
        // The numbers stand in the middle of their lines, so half of one sticks out above and below.
        val edge = maxOf(numbers.maxOf { it.size.height } / 2f, round + thin)
        val left = numbers.maxOf { it.size.width } + 8.dp.toPx()
        val tall = size.height - edge * 2
        fun height(at: Float) = edge + tall * (1 - at)
        val start = left + round + thin
        val wide = size.width - round - thin - start
        fun at(value: DayValue) = Offset(start + wide * dayAt(value.date, chart.from, chart.to), height(axis.at(value.value / GRAMS)))

        axis.ticks.forEachIndexed { index, tick ->
            val y = height(axis.at(tick))
            drawLine(grid, Offset(left, y), Offset(size.width, y), 1.dp.toPx())
            val number = numbers[index]
            drawText(number, topLeft = Offset(left - 8.dp.toPx() - number.size.width, y - number.size.height / 2f))
        }
        chart.circles.forEach { drawCircle(circle, round, at(it), style = Stroke(thin)) }
        chart.lines.forEach { line ->
            val path = Path()
            line.forEachIndexed { index, value -> at(value).let { if (index == 0) path.moveTo(it.x, it.y) else path.lineTo(it.x, it.y) } }
            drawPath(path, series, style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        chart.dots.forEach { drawCircle(series, 3.dp.toPx(), at(it)) }
    }
}
