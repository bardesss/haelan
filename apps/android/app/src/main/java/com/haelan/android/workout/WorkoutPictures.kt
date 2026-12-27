package com.haelan.android.workout

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.res.dimensionResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.ui.rememberPartText
import com.haelan.android.ui.week

/** The bars before this activity's own, as the website fades them. */
private const val EARLIER = 0.5f

/** The route's, with streets under it and without. */
internal val ROUTE_HEIGHT = 150.dp

/** Light enough that the line over it is still read. */
private const val BAND = 0.22f

@Composable
internal fun zoneColor(zone: Zone): Color = colorResource(
    when (zone) {
        Zone.LIGHT -> R.color.zone_light
        Zone.MODERATE -> R.color.zone_moderate
        Zone.VIGOROUS -> R.color.zone_vigorous
        Zone.PEAK -> R.color.zone_peak
    },
)

private fun pathOf(points: List<Offset>) = Path().apply {
    points.forEachIndexed { index, at -> if (index == 0) moveTo(at.x, at.y) else lineTo(at.x, at.y) }
}

/** Where an activity went, as a line without a map: from the green dot to the dark one. */
@Composable
fun RouteLine(points: List<RoutePoint>, spoken: String, modifier: Modifier = Modifier) {
    val line = colorResource(R.color.chart_series)
    val start = colorResource(R.color.positive)
    val end = colorResource(R.color.text_primary)
    val card = colorResource(R.color.surface_card)
    Canvas(modifier.fillMaxWidth().height(ROUTE_HEIGHT).clearAndSetSemantics { contentDescription = spoken }) {
        val dot = 6.dp.toPx()
        val edge = dot + 2.dp.toPx()
        val at = fitRoute(points, size.width - edge * 2, size.height - edge * 2).map { it + Offset(edge, edge) }
        if (at.isEmpty()) return@Canvas
        drawPath(pathOf(at), line, style = Stroke(4.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        for ((spot, color) in listOf(at.first() to start, at.last() to end)) {
            drawCircle(card, edge, spot)
            drawCircle(color, dot, spot)
        }
    }
}

/** This activity beside the ones of its type before it, the oldest at the start. A faster pace is a taller bar. */
@Composable
fun Earlier(hero: WorkoutFigure, label: String, modifier: Modifier = Modifier) {
    val color = colorResource(R.color.chart_series)
    val spoken = rememberPartText().chart.spoken(hero.figure.week(label))
    val heights = barHeights(hero.figure.strip.map { it.value }, hero.lowerIsBetter)
    Canvas(modifier.width(104.dp).height(64.dp).clearAndSetSemantics { contentDescription = spoken }) {
        val column = size.width / heights.size
        val wide = minOf(column * 0.72f, 20.dp.toPx())
        heights.forEachIndexed { index, share ->
            if (share == null) return@forEachIndexed
            val tall = size.height * share
            drawRoundRect(
                color, Offset(column * index + (column - wide) / 2, size.height - tall), Size(wide, tall), CornerRadius(3.dp.toPx()),
                alpha = if (index == heights.lastIndex) 1f else EARLIER,
            )
        }
    }
}

/** The heart rate from the start to the end of an activity, over the zones it went through. */
@Composable
fun HeartRateLine(heartRate: HeartRate, bounds: ZoneBounds?, seconds: Double, modifier: Modifier = Modifier) {
    val scale = remember(heartRate) { heartRate.scale() } ?: return
    val runs = remember(heartRate) { heartRate.runs() }
    val line = colorResource(R.color.chart_series)
    val bands = bounds?.let { zoneBands(it, scale) }.orEmpty().map { (zone, part) -> zoneColor(zone) to part }
    // The words over it say its highest, and the bar under it the zones.
    Canvas(modifier.fillMaxWidth().height(110.dp).clearAndSetSemantics {}) {
        fun height(share: Float) = size.height * (1 - share)
        for ((color, part) in bands) {
            drawRect(color, Offset(0f, height(part.endInclusive)), Size(size.width, height(part.start) - height(part.endInclusive)), alpha = BAND)
        }
        fun at(beat: Beat) = Offset((size.width * beat.atSeconds / seconds).toFloat().coerceIn(0f, size.width), height(scale.at(beat.bpm)))
        for (run in runs) {
            if (run.size == 1) drawCircle(line, 1.5.dp.toPx(), at(run.single()))
            else drawPath(pathOf(run.map(::at)), line, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}

/** What stands under the two ends of a [HeartRateLine]. */
@Composable
fun LineEnds(ends: Pair<String, String>) {
    Row(Modifier.fillMaxWidth().padding(top = dimensionResource(R.dimen.space_1)).clearAndSetSemantics {}, Arrangement.SpaceBetween) {
        ends.toList().forEach { Text(it, style = MaterialTheme.typography.bodySmall, color = colorResource(R.color.text_faint)) }
    }
}
