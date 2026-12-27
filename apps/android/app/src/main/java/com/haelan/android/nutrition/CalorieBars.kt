package com.haelan.android.nutrition

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.ui.barWidth
import com.haelan.android.ui.drawBands
import com.haelan.android.ui.geometry.ChartPoint
import com.haelan.android.ui.geometry.bands
import com.haelan.android.ui.geometry.chartScale
import com.haelan.android.ui.geometry.columnMiddle

/**
 * The calories of each day over their usual range. A day that counts is a whole bar, one that looks
 * partly logged is striped, and today, which is still going on, is an outline. [spoken] is what a
 * screen reader hears. Draws nothing when no day has a value.
 */
@Composable
internal fun CalorieBars(bars: List<Pair<ChartPoint, BarKind>>, spoken: String, height: Dp) {
    val points = bars.map { it.first }
    val scale = chartScale(points, zeroBased = true) ?: return
    val color = colorResource(R.color.chart_series)
    val band = colorResource(R.color.chart_band)
    Canvas(Modifier.fillMaxWidth().height(height).clearAndSetSemantics { contentDescription = spoken }) {
        drawBands(bands(points), points.size, scale, band)
        val wide = barWidth(points.size)
        bars.forEachIndexed { index, (point, kind) ->
            val value = point.value ?: return@forEachIndexed
            val tall = maxOf(size.height * scale.at(value), 2.dp.toPx())
            val at = Rect(Offset(columnMiddle(index, points.size, size.width) - wide / 2, size.height - tall), Size(wide, tall))
            when (kind) {
                BarKind.COUNTED -> drawRoundRect(color, at.topLeft, at.size, corner(wide))
                BarKind.PARTLY -> {
                    stripes(at, color)
                    outline(at, color)
                }
                BarKind.TODAY -> outline(at, color)
            }
        }
    }
}

private fun DrawScope.corner(wide: Float) = CornerRadius(minOf(3.dp.toPx(), wide / 2))

/** A line inside [bar]'s own edge, so an outlined bar is as wide as a whole one. */
private fun DrawScope.outline(bar: Rect, color: Color) {
    val line = 1.5.dp.toPx()
    val inside = Size(maxOf(bar.width - line, 0f), maxOf(bar.height - line, 0f))
    drawRoundRect(color, bar.topLeft + Offset(line / 2, line / 2), inside, corner(bar.width), Stroke(line))
}

/** Lines that go up to the right, cut off at [bar]'s edge. */
private fun DrawScope.stripes(bar: Rect, color: Color) {
    val step = 5.dp.toPx()
    clipPath(Path().apply { addRoundRect(RoundRect(bar, corner(bar.width))) }) {
        var x = bar.left - bar.height
        while (x < bar.right) {
            drawLine(color, Offset(x, bar.bottom), Offset(x + bar.height, bar.top), 1.5.dp.toPx())
            x += step
        }
    }
}
