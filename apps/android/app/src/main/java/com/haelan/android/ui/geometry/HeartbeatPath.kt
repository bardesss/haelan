package com.haelan.android.ui.geometry

import androidx.compose.ui.graphics.vector.PathNode
import androidx.compose.ui.graphics.vector.PathParser
import kotlin.math.hypot

/**
 * The brand mark on its box of 24 by 24, an H whose crossbar is a heartbeat: the two paths of
 * ic_brand_mark.xml, as text, because a drawable cannot be drawn one stretch at a time.
 * apps/web/test/brand-mark.test.tsx holds them to the other copies.
 */
object HeartbeatPath {
    const val BOX = 24f
    const val STEMS = "M5 4v16M19 4v16"
    const val PULSE = "M5 12h3.9l.9 1.5 1.4-6.2 1.8 8.6 1-3.9H19"
}

data class PathPoint(val x: Float, val y: Float)

/** The corners of each line in [path], which may hold only straight ones. */
fun corners(path: String): List<List<PathPoint>> {
    val lines = mutableListOf<MutableList<PathPoint>>()
    fun last() = lines.last().last()
    for (node in PathParser().parsePathString(path).toNodes()) {
        when (node) {
            is PathNode.MoveTo -> lines += mutableListOf(PathPoint(node.x, node.y))
            is PathNode.RelativeLineTo -> lines.last() += PathPoint(last().x + node.dx, last().y + node.dy)
            is PathNode.RelativeHorizontalTo -> lines.last() += last().copy(x = last().x + node.dx)
            is PathNode.HorizontalTo -> lines.last() += last().copy(x = node.x)
            is PathNode.RelativeVerticalTo -> lines.last() += last().copy(y = last().y + node.dy)
            else -> error("the mark has only straight lines, not $node")
        }
    }
    return lines
}

/** The part of [line] between two shares of its length. Empty when that part lies before or after it. */
fun stretch(line: List<PathPoint>, from: Float, to: Float): List<PathPoint> {
    val lengths = line.zipWithNext { a, b -> hypot(b.x - a.x, b.y - a.y) }
    val total = lengths.sum()
    val start = from.coerceIn(0f, 1f) * total
    val end = to.coerceIn(0f, 1f) * total
    if (end <= start) return emptyList()
    val part = mutableListOf<PathPoint>()
    var walked = 0f
    lengths.forEachIndexed { index, length ->
        val a = line[index]
        val b = line[index + 1]
        fun at(distance: Float) = ((distance - walked) / length).let { PathPoint(a.x + (b.x - a.x) * it, a.y + (b.y - a.y) * it) }
        if (length > 0f && walked + length > start && walked < end) {
            if (part.isEmpty()) part += at(maxOf(start, walked))
            part += at(minOf(end, walked + length))
        }
        walked += length
    }
    return part
}

/** One beat, and how long work has to take before the mark starts to move. */
const val BEAT_MS = 1600L
const val BEAT_AFTER_MS = 300L

// The bright stretch: its length as a share of the line it runs along, and the share of the beat it
// takes to run from before the start to past the end.
private const val LONG_STRETCH = 0.16f
private const val MARK_STRETCH = 0.45f
private const val MARK_RUN = 0.75f

/** Where the bright stretch is at [phase] of a beat, 0 to 1, along the line to both edges of the screen. */
fun brightOnLine(phase: Float): ClosedFloatingPointRange<Float> = bright(phase, LONG_STRETCH)

/** The same along the mark's own crossbar, which it has left again before the beat is over. */
fun brightOnMark(phase: Float): ClosedFloatingPointRange<Float> = bright((phase / MARK_RUN).coerceAtMost(1f), MARK_STRETCH)

private fun bright(run: Float, length: Float): ClosedFloatingPointRange<Float> {
    val head = run * (1f + length)
    return (head - length)..head
}

private const val THUMP = 0.09f
private const val THUMP_FROM = 0.5f
private const val THUMP_TOP = 0.58f
private const val THUMP_TO = 0.72f

/** How large the mark is at [phase] of a beat: 1, but for one small thump. */
fun thump(phase: Float): Float {
    fun easeOut(x: Float) = 1f - (1f - x) * (1f - x)
    return when {
        phase <= THUMP_FROM || phase >= THUMP_TO -> 1f
        phase <= THUMP_TOP -> 1f + THUMP * easeOut((phase - THUMP_FROM) / (THUMP_TOP - THUMP_FROM))
        else -> 1f + THUMP * (1f - easeOut((phase - THUMP_TOP) / (THUMP_TO - THUMP_TOP)))
    }
}
