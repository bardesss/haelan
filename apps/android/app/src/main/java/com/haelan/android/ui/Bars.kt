package com.haelan.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.ui.geometry.ChartBand
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartScale
import com.haelan.android.ui.geometry.bands
import com.haelan.android.ui.geometry.chartScale
import com.haelan.android.ui.geometry.columnMiddle
import kotlin.math.abs

/** The bars beside the chosen one, as the website fades them. */
internal const val OTHER_BARS = 0.5f
private const val BAND_ALPHA = 0.5f
private const val BAR_SHARE = 0.72f
private val WIDEST_BAR = 32.dp

/** The width of a bar when [count] of them share the chart. */
internal fun DrawScope.barWidth(count: Int): Float = minOf(size.width / count * BAR_SHARE, WIDEST_BAR.toPx())

/** The usual ranges behind a chart. */
internal fun DrawScope.drawBands(all: List<ChartBand>, count: Int, scale: ChartScale, color: Color) {
    val column = size.width / count
    all.forEach { band ->
        val top = size.height * (1 - scale.at(band.high))
        val bottom = size.height * (1 - scale.at(band.low))
        drawRoundRect(
            color, Offset(band.first * column, top), Size((band.last - band.first + 1) * column, maxOf(bottom - top, 1.dp.toPx())),
            CornerRadius(4.dp.toPx()), alpha = BAND_ALPHA,
        )
    }
}

/**
 * A figure as bars, over its usual range where the points have one. With [selected] that bar is
 * whole and the others are faded; without it all are whole. A point without a value is a gap, and a
 * value of nothing a thin line. Draws nothing when no point has a value.
 */
@Composable
fun Bars(data: ChartData, selected: Int?, height: Dp, modifier: Modifier = Modifier, color: Color = colorResource(R.color.chart_series)) {
    val scale = chartScale(data.points, data.zeroBased) ?: return
    val band = colorResource(R.color.chart_band)
    val spoken = rememberPartText().chart.spoken(data)
    Canvas(modifier.fillMaxWidth().height(height).clearAndSetSemantics { contentDescription = spoken }) {
        val count = data.points.size
        drawBands(bands(data.points), count, scale, band)
        val wide = barWidth(count)
        val round = CornerRadius(minOf(3.dp.toPx(), wide / 2))
        val floor = size.height * (1 - scale.at(maxOf(scale.min, 0.0).coerceAtMost(scale.max)))
        data.points.forEachIndexed { index, point ->
            val value = point.value ?: return@forEachIndexed
            val end = size.height * (1 - scale.at(value))
            val tall = maxOf(abs(floor - end), 2.dp.toPx())
            val top = if (end <= floor) floor - tall else floor
            drawRoundRect(
                color, Offset(columnMiddle(index, count, size.width) - wide / 2, top), Size(wide, tall), round,
                alpha = if (selected == null || selected == index) 1f else OTHER_BARS,
            )
        }
    }
}

/**
 * The dates under a chart of the same width: a letter under each column of a week, otherwise the
 * first and the last. [points] are each point's first and last date.
 */
@Composable
fun ChartDates(points: List<Pair<String, String>>, modifier: Modifier = Modifier) {
    val labels = rememberPartText().chart.axis(points)
    val each = labels.size == points.size
    // The chart says its dates itself.
    Row(modifier.fillMaxWidth().padding(top = dimensionResource(R.dimen.space_1)).clearAndSetSemantics {}, Arrangement.SpaceBetween) {
        labels.forEach { label ->
            Text(
                label,
                if (each) Modifier.weight(1f) else Modifier,
                style = MaterialTheme.typography.bodySmall,
                color = colorResource(R.color.text_faint),
                textAlign = TextAlign.Center,
            )
        }
    }
}
