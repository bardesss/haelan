package com.haelan.android.ui

import android.content.Context
import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.colorResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.haelan.android.R
import com.haelan.android.ui.geometry.BEAT_AFTER_MS
import com.haelan.android.ui.geometry.BEAT_MS
import com.haelan.android.ui.geometry.HeartbeatPath
import com.haelan.android.ui.geometry.PathPoint
import com.haelan.android.ui.geometry.brightOnLine
import com.haelan.android.ui.geometry.brightOnMark
import com.haelan.android.ui.geometry.corners
import com.haelan.android.ui.geometry.stretch
import com.haelan.android.ui.geometry.thump
import kotlinx.coroutines.delay

/** [LINE] runs on to both edges of its room, [MARK] is the mark alone, [RING] has progress around it. */
enum class HeartbeatStyle(internal val size: Dp) { LINE(84.dp), MARK(40.dp), RING(132.dp) }

private val STEMS = corners(HeartbeatPath.STEMS)
private val PULSE = corners(HeartbeatPath.PULSE).single()
private val MIDDLE = PathPoint(HeartbeatPath.BOX / 2, HeartbeatPath.BOX / 2)

private const val RAIL_ALPHA = 0.35f
private const val DIM_ALPHA = 0.35f
private const val MARK_IN_RING = 0.46f

/** Whether the phone allows movement. */
internal fun animationsOn(context: Context): Boolean =
    Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f

/** True once [busy] has lasted long enough to say so, so that a quick answer does not flash. */
@Composable
internal fun lastsAWhile(busy: Boolean): Boolean {
    var long by remember { mutableStateOf(false) }
    LaunchedEffect(busy) {
        if (busy) delay(BEAT_AFTER_MS)
        long = busy
    }
    return busy && long
}

/**
 * The mark, beating while the app is [busy] and standing still otherwise: a moving heart always
 * means work, never a measurement. It starts after 0.3 seconds, and does not move at all with
 * animations off, so [spoken], which a screen reader hears while it is busy, belongs on screen too.
 *
 * [progress], 0 to 1, fills the ring of [HeartbeatStyle.RING]; a full ring is green and still.
 */
@Composable
fun Heartbeat(
    busy: Boolean,
    style: HeartbeatStyle,
    progress: Float? = null,
    spoken: String,
    modifier: Modifier = Modifier,
    size: Dp = style.size,
    color: Color = colorResource(R.color.accent),
) {
    val done = style == HeartbeatStyle.RING && progress != null && progress >= 1f
    Heart(lastsAWhile(busy && !done), style, progress, spoken, modifier, size, color)
}

/** A [Heartbeat] whose [working] has already lasted long enough to say so. */
@Composable
internal fun Heart(
    working: Boolean,
    style: HeartbeatStyle,
    progress: Float? = null,
    spoken: String,
    modifier: Modifier = Modifier,
    size: Dp = style.size,
    color: Color = colorResource(R.color.accent),
) {
    val context = LocalContext.current
    val beating = working && remember(working) { animationsOn(context) }
    // Read only while drawing, so a beat redraws the mark and composes nothing.
    val phase = remember { mutableFloatStateOf(0f) }
    LaunchedEffect(beating) {
        if (!beating) return@LaunchedEffect
        val start = withFrameMillis { it }
        while (true) withFrameMillis { phase.floatValue = ((it - start) % BEAT_MS) / BEAT_MS.toFloat() }
    }
    val track = colorResource(R.color.surface_inset)
    val full = colorResource(R.color.positive)
    val box = if (style == HeartbeatStyle.LINE) modifier.fillMaxWidth().height(size) else modifier.size(size)
    Canvas(
        box.clearAndSetSemantics {
            if (working) {
                contentDescription = spoken
                liveRegion = LiveRegionMode.Polite
            }
        },
    ) {
        val now = if (beating) phase.floatValue else null
        when (style) {
            HeartbeatStyle.LINE -> drawMark(this.size.height, color, now, line = true)
            HeartbeatStyle.MARK -> drawMark(this.size.height, color, now, line = false)
            HeartbeatStyle.RING -> {
                drawRing(progress ?: 0f, track, if (progress != null && progress >= 1f) full else color)
                drawMark(this.size.height * MARK_IN_RING, color, now, line = false)
            }
        }
    }
}

private fun DrawScope.drawRing(progress: Float, track: Color, color: Color) {
    val wide = size.width * 0.068f
    val corner = Offset(wide / 2, wide / 2)
    val box = Size(size.width - wide, size.height - wide)
    drawArc(track, 0f, 360f, useCenter = false, topLeft = corner, size = box, style = Stroke(wide))
    if (progress > 0f) {
        drawArc(color, -90f, 360f * progress.coerceAtMost(1f), useCenter = false, topLeft = corner, size = box, style = Stroke(wide, cap = StrokeCap.Round))
    }
}

/** The mark [tall] high in the middle, at [phase] of a beat, or still without one. */
private fun DrawScope.drawMark(tall: Float, color: Color, phase: Float?, line: Boolean) {
    val unit = tall / HeartbeatPath.BOX
    val left = (size.width - tall) / 2
    val top = (size.height - tall) / 2
    fun at(point: PathPoint) = Offset(left + point.x * unit, top + point.y * unit)
    fun stroke(points: List<PathPoint>, alpha: Float, wide: Float = 2f) {
        if (points.size < 2) return
        val path = Path()
        points.forEachIndexed { index, point -> at(point).let { if (index == 0) path.moveTo(it.x, it.y) else path.lineTo(it.x, it.y) } }
        drawPath(path, color, alpha, Stroke(wide * unit, cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
    // Both edges of the room, on the mark's own box.
    val start = PathPoint(-left / unit, MIDDLE.y)
    val end = PathPoint((size.width - left) / unit, MIDDLE.y)
    if (line) {
        stroke(listOf(start, PathPoint(PULSE.first().x - 1, MIDDLE.y)), RAIL_ALPHA, 1.1f)
        stroke(listOf(PathPoint(PULSE.last().x + 1, MIDDLE.y), end), RAIL_ALPHA, 1.1f)
    }
    scale(phase?.let(::thump) ?: 1f, at(MIDDLE)) {
        STEMS.forEach { stroke(it, 1f) }
        stroke(PULSE, if (phase == null) 1f else DIM_ALPHA)
    }
    if (phase != null) {
        val bright = if (line) brightOnLine(phase) else brightOnMark(phase)
        stroke(stretch(if (line) listOf(start) + PULSE + end else PULSE, bright.start, bright.endInclusive), 1f)
    }
}
