package com.haelan.android.bodyage

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.haelan.android.R
import com.haelan.android.ui.PartCard
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint
import com.haelan.android.ui.geometry.columnMiddle
import com.haelan.android.ui.geometry.lineRuns
import com.haelan.android.ui.judgedColor
import com.haelan.android.ui.rememberPartText

/** From this letter size on, what the dashes are stands under the months, and a bar under its factor. */
private const val UNDER_FROM = 1.3f

/** In less room than this a bar stands under its factor at any letter size, or a long name would break. */
private val NARROW = 280.dp

private fun DrawScope.dashes() = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))

/**
 * A year of body ages by month as a line, with the calendar age dashed through it. The last month
 * stands out: it is the age above the chart. The lowest and the highest age stand beside it, since
 * the chart does not start at nothing. [title] is what a screen reader hears first.
 */
@Composable
internal fun AgeLines(chart: AgeChart, title: String, words: BodyAgeWords) {
    val text = rememberPartText()
    val faint = colorResource(R.color.text_faint)
    val series = colorResource(R.color.chart_series)
    val chosen = colorResource(R.color.text_primary)
    val points = remember(chart) { chart.slots.map { ChartPoint(it.date, it.date, it.bodyAge) } }
    val spoken = remember(chart, title, text, words) {
        val calendar = chart.slots.last().calendarAge?.let { ", ${words.calendarAge} ${words.age(it)}" }.orEmpty()
        text.chart.spoken(ChartData(title, "body_age", "years", 1, points, average = null, zeroBased = false), months = true) + calendar
    }
    val measurer = rememberTextMeasurer()
    val style = MaterialTheme.typography.bodySmall.copy(color = faint)
    val marks = chart.marks.map { it to measurer.measure(words.age(it).toString(), style) }
    Canvas(Modifier.fillMaxWidth().height(120.dp).clearAndSetSemantics { contentDescription = spoken }) {
        val left = marks.maxOf { it.second.size.width } + 4.dp.toPx()
        fun height(age: Double) = size.height * (1 - chart.scale.at(age))
        fun at(index: Int, age: Double) = Offset(left + columnMiddle(index, points.size, size.width - left), height(age))
        marks.forEach { (age, number) ->
            val tall = number.size.height.toFloat()
            drawText(number, topLeft = Offset(0f, (height(age) - tall / 2).coerceIn(0f, maxOf(0f, size.height - tall))))
        }
        fun path(places: List<Offset>) = Path().apply {
            places.forEachIndexed { step, place -> if (step == 0) moveTo(place.x, place.y) else lineTo(place.x, place.y) }
        }
        // A birthday does not wait for a measurement: this line goes on where the other has a gap.
        val calendar = chart.slots.mapIndexedNotNull { index, slot -> slot.calendarAge?.let { at(index, it) } }
        drawPath(path(calendar), faint, style = Stroke(1.5.dp.toPx(), pathEffect = dashes()))
        val runs = lineRuns(points).map { run -> run.map { at(it, checkNotNull(points[it].value)) } }
        runs.filter { it.size > 1 }.forEach {
            drawPath(path(it), series, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        val places = runs.flatten()
        places.dropLast(1).forEach { drawCircle(series, 3.5.dp.toPx(), it) }
        drawCircle(chosen, 5.dp.toPx(), places.last())
    }
    val ends = text.chart.ends(chart.slots.first().date, chart.slots.last().date, months = true)
    val under = LocalDensity.current.fontScale >= UNDER_FROM
    // The chart has said all of this.
    Column(
        Modifier.fillMaxWidth().padding(top = dimensionResource(R.dimen.space_2)).clearAndSetSemantics {},
        Arrangement.spacedBy(dimensionResource(R.dimen.space_1)), Alignment.CenterHorizontally,
    ) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            Small(ends.first())
            if (!under) DashedIs(words.calendarAge)
            Small(ends.last())
        }
        if (under) DashedIs(words.calendarAge)
    }
}

@Composable
private fun Small(text: String) = Text(text, style = MaterialTheme.typography.bodySmall, color = colorResource(R.color.text_faint))

/** What the dashed line is. */
@Composable
private fun DashedIs(name: String) {
    val line = colorResource(R.color.text_faint)
    Row(horizontalArrangement = Arrangement.spacedBy(dimensionResource(R.dimen.space_1)), verticalAlignment = Alignment.CenterVertically) {
        Canvas(Modifier.size(18.dp, 2.dp)) {
            drawLine(line, Offset(0f, size.height / 2), Offset(size.width, size.height / 2), 1.5.dp.toPx(), pathEffect = dashes())
        }
        Small(name)
    }
}

/** What moves the body age: every factor that counts, in the order it is given, with its years as a bar around zero. */
@Composable
internal fun Factors(factors: List<Factor>, words: BodyAgeWords) {
    val bars = remember(factors) { yearBars(factors) }
    PartCard {
        Row(Modifier.fillMaxWidth().padding(bottom = dimensionResource(R.dimen.space_2)), Arrangement.spacedBy(dimensionResource(R.dimen.space_3))) {
            Text(words.factors, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
            // A screen reader hears the unit with each number.
            Text(
                stringResource(R.string.body_age_column), Modifier.clearAndSetSemantics {},
                style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted),
            )
        }
        BoxWithConstraints {
            val under = LocalDensity.current.fontScale >= UNDER_FROM || maxWidth < NARROW
            Column {
                factors.forEachIndexed { index, factor ->
                    HorizontalDivider(color = colorResource(R.color.border_subtle))
                    FactorRow(factor, bars[index], under, words)
                }
            }
        }
    }
}

@Composable
private fun FactorRow(factor: Factor, bar: ClosedFloatingPointRange<Float>, under: Boolean, words: BodyAgeWords) {
    val gap = dimensionResource(R.dimen.space_3)
    val row = Modifier.fillMaxWidth().padding(vertical = dimensionResource(R.dimen.space_2)).semantics(mergeDescendants = true) {}
    if (under) {
        Column(row, Arrangement.spacedBy(dimensionResource(R.dimen.space_2))) {
            Named(factor, words)
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(gap), Alignment.CenterVertically) {
                YearsBar(factor, bar, words, Modifier.weight(1f))
                Years(factor, words)
            }
        }
    } else {
        Row(row, Arrangement.spacedBy(gap), Alignment.CenterVertically) {
            Named(factor, words, Modifier.weight(1f))
            YearsBar(factor, bar, words, Modifier.width(80.dp))
            Years(factor, words)
        }
    }
}

@Composable
private fun Named(factor: Factor, words: BodyAgeWords, modifier: Modifier = Modifier) {
    Column(modifier) {
        Text(words.name(factor), style = MaterialTheme.typography.bodyLarge, color = colorResource(R.color.text_primary))
        Text(words.value(factor), style = MaterialTheme.typography.bodyMedium, color = colorResource(R.color.text_muted))
    }
}

@Composable
private fun Years(factor: Factor, words: BodyAgeWords) {
    val years = words.years(factor)
    val spoken = words.spokenYears(factor)
    // As wide in every row, so the bars stand under each other.
    val width = with(LocalDensity.current) { 40.sp.toDp() }
    Text(
        years.text,
        Modifier.widthIn(min = width).semantics { contentDescription = spoken },
        style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold),
        color = judgedColor(years.judged), textAlign = TextAlign.End,
    )
}

/** Fewer years to the left of the middle, more to the right. The number beside it says the same. */
@Composable
private fun YearsBar(factor: Factor, bar: ClosedFloatingPointRange<Float>, words: BodyAgeWords, modifier: Modifier) {
    val track = colorResource(R.color.surface_inset)
    val middle = colorResource(R.color.text_faint)
    val fill = judgedColor(words.years(factor).judged)
    Canvas(modifier.height(14.dp).clearAndSetSemantics {}) {
        val thick = 8.dp.toPx()
        val top = (size.height - thick) / 2
        val round = CornerRadius(thick / 2)
        val centre = size.width / 2
        drawRoundRect(track, Offset(0f, top), Size(size.width, thick), round)
        val long = size.width * (bar.endInclusive - bar.start)
        if (long > 0) drawRoundRect(fill, Offset(size.width * bar.start, top), Size(long, thick), round)
        drawLine(middle, Offset(centre, 0f), Offset(centre, size.height), 1.5.dp.toPx())
    }
}
