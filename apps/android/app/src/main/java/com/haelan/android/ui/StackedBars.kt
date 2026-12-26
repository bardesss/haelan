package com.haelan.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.Dp
import com.haelan.android.ui.geometry.StackedPoint
import com.haelan.android.ui.geometry.columnMiddle
import com.haelan.android.ui.geometry.stack
import com.haelan.android.ui.geometry.stackTop

/**
 * Bars made of parts, as the sleep stages of a month: each point's parts from the bottom up, in the
 * [colors] of the same order. [title] is what a screen reader calls the chart. Draws nothing when
 * there is nothing in any bar.
 */
@Composable
fun StackedBars(title: String, points: List<StackedPoint>, colors: List<Color>, selected: Int?, height: Dp, modifier: Modifier = Modifier) {
    val top = stackTop(points) ?: return
    val spoken = rememberPartText().chart.spokenDates(title, points.map { it.from to it.to })
    Canvas(modifier.fillMaxWidth().height(height).clearAndSetSemantics { contentDescription = spoken }) {
        val wide = barWidth(points.size)
        points.forEachIndexed { index, point ->
            val left = columnMiddle(index, points.size, size.width) - wide / 2
            stack(point.parts, top).forEachIndexed { part, at ->
                if (at == null) return@forEachIndexed
                drawRect(
                    colors[part], Offset(left, size.height * (1 - at.endInclusive)), Size(wide, size.height * (at.endInclusive - at.start)),
                    alpha = if (selected == null || selected == index) 1f else OTHER_BARS,
                )
            }
        }
    }
}
