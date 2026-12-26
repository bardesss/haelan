package com.haelan.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.bands
import com.haelan.android.ui.geometry.chartScale
import com.haelan.android.ui.geometry.columnMiddle
import com.haelan.android.ui.geometry.lineRuns
import com.haelan.android.ui.geometry.nearestPoint
import com.haelan.android.ui.geometry.stepTo
import kotlin.math.ceil
import kotlin.math.floor

private const val MANY_POINTS = 14
private const val ROUNDING = 0.01f

/**
 * A figure as a line over its usual range, broken where a point has no value. A dot takes the
 * colour of the server's verdict. With [selected] a line marks that reading, without it the last
 * reading stands out. Draws nothing when no point has a value.
 *
 * With [onSelect] a finger on the chart picks the nearest reading and keeps the drag to itself, so a
 * [WindowPager] around it does not move. A screen reader steps through the readings as on a slider.
 */
@Composable
fun LineChart(data: ChartData, selected: Int?, height: Dp, modifier: Modifier = Modifier, onSelect: ((Int) -> Unit)? = null) {
    val scale = chartScale(data.points, data.zeroBased) ?: return
    val series = colorResource(R.color.chart_series)
    val positive = colorResource(R.color.positive)
    val negative = colorResource(R.color.negative)
    val band = colorResource(R.color.chart_band)
    val chosen = colorResource(R.color.text_primary)
    val axis = colorResource(R.color.text_faint)
    val card = colorResource(R.color.surface_card)
    val words = rememberPartText().chart
    val spoken = words.spoken(data)
    val points = data.points
    val select by rememberUpdatedState(onSelect)

    val gestures = if (onSelect == null) Modifier else Modifier
        .pointerInput(points) {
            detectTapGestures { at -> nearestPoint(points, at.x, size.width.toFloat())?.let { select?.invoke(it) } }
        }
        .pointerInput(points) {
            fun pick(x: Float) { nearestPoint(points, x, size.width.toFloat())?.let { select?.invoke(it) } }
            detectHorizontalDragGestures(onDragStart = { pick(it.x) }) { change, _ ->
                change.consume()
                pick(change.position.x)
            }
        }
    val reading = selected?.let { points.getOrNull(it) }?.let { point -> point.value?.let { "${words.date(point)}, ${words.figure(data, it)}" } }

    Canvas(
        modifier.fillMaxWidth().height(height).then(gestures).clearAndSetSemantics {
            contentDescription = spoken
            if (onSelect != null && selected != null && points.size > 1) {
                reading?.let { stateDescription = it }
                progressBarRangeInfo = ProgressBarRangeInfo(selected.toFloat(), 0f..points.lastIndex.toFloat(), points.size - 2)
                setProgress { target ->
                    // Any step goes on by at least one reading, however few of them there are.
                    val wanted = if (target > selected) ceil(target - ROUNDING) else floor(target + ROUNDING)
                    val to = stepTo(points, selected, wanted.toInt().coerceIn(points.indices))
                    if (to == selected) false else { onSelect(to); true }
                }
            }
        },
    ) {
        fun at(index: Int) = points[index].value?.let { Offset(columnMiddle(index, points.size, size.width), size.height * (1 - scale.at(it))) }
        drawBands(bands(points), points.size, scale, band)
        selected?.let { at(it) }?.let { drawLine(axis, Offset(it.x, 0f), Offset(it.x, size.height), 1.5.dp.toPx()) }
        val runs = lineRuns(points)
        runs.filter { it.size > 1 }.forEach { run ->
            val path = Path()
            run.mapNotNull(::at).forEachIndexed { step, point -> if (step == 0) path.moveTo(point.x, point.y) else path.lineTo(point.x, point.y) }
            drawPath(path, series, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        val dot = (if (points.size > MANY_POINTS) 2.5f else 4f).dp.toPx()
        val outstanding = selected ?: runs.lastOrNull()?.last()
        runs.flatten().forEach { index ->
            val color = when (points[index].judged) {
                GlanceJudgement.BETTER -> positive
                GlanceJudgement.WORSE -> negative
                null -> series
            }
            if (index != outstanding) at(index)?.let { drawCircle(color, dot, it) }
        }
        outstanding?.let { at(it) }?.let {
            drawCircle(card, dot + 4.dp.toPx(), it)
            drawCircle(chosen, dot + 1.5.dp.toPx(), it)
        }
    }
}
