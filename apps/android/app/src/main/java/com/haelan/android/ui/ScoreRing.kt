package com.haelan.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.geometry.ringSweep
import kotlin.math.roundToLong

/** Letters in the ring grow with the phone's own size up to here: past it they would touch the ring. */
private const val RING_LETTERS = 1.4f

/**
 * The recovery index as a ring that fills clockwise from the top, with the number in the middle.
 * Green or red only where the server [judged] the score, and the chart's own colour otherwise. A day
 * without a score is an empty ring around [emptyText]. [spoken] is all a screen reader hears of it.
 */
@Composable
fun ScoreRing(value: Double?, judged: GlanceJudgement?, emptyText: String, spoken: String, modifier: Modifier = Modifier, size: Dp = 112.dp) {
    val track = colorResource(R.color.surface_inset)
    val fill = colorResource(
        when (judged) {
            GlanceJudgement.BETTER -> R.color.positive
            GlanceJudgement.WORSE -> R.color.negative
            null -> R.color.chart_series
        },
    )
    val measurer = rememberTextMeasurer()
    val number = MaterialTheme.typography.headlineLarge.copy(color = colorResource(R.color.text_primary), fontWeight = FontWeight.Bold)
    val empty = MaterialTheme.typography.bodySmall.copy(color = colorResource(R.color.text_muted), textAlign = TextAlign.Center)
    Canvas(modifier.size(size).clearAndSetSemantics { contentDescription = spoken }) {
        val stroke = this.size.width * 0.1f
        val radius = (this.size.width - stroke) / 2
        val middle = Offset(this.size.width / 2, this.size.height / 2)
        drawCircle(track, radius, middle, style = Stroke(stroke))
        ringSweep(value)?.let {
            drawArc(
                fill, it.startDegrees, it.sweepDegrees, useCenter = false,
                topLeft = Offset(middle.x - radius, middle.y - radius), size = Size(radius * 2, radius * 2),
                style = Stroke(stroke, cap = StrokeCap.Round),
            )
        }
        val style = if (value != null) number else empty
        val shrink = minOf(fontScale, RING_LETTERS) / fontScale
        val label = measurer.measure(
            value?.roundToLong()?.toString() ?: emptyText,
            style.copy(fontSize = style.fontSize * shrink, lineHeight = style.lineHeight * shrink),
            constraints = Constraints(maxWidth = ((radius - stroke / 2) * 1.7f).toInt()),
        )
        drawText(label, topLeft = Offset(middle.x - label.size.width / 2f, middle.y - label.size.height / 2f))
    }
}
