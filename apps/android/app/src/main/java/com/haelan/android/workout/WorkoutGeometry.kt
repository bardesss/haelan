package com.haelan.android.workout

import androidx.compose.ui.geometry.Offset
import com.haelan.android.ui.geometry.ChartPoint
import com.haelan.android.ui.geometry.ChartScale
import com.haelan.android.ui.geometry.chartScale
import kotlin.math.cos

/** These points with each longitude counted on from the first, so that a route over the date line stays in one piece. */
fun List<RoutePoint>.inOnePiece(): List<RoutePoint> {
    val first = firstOrNull()?.longitude ?: return this
    return map { it.copy(longitude = first + Math.IEEEremainder(it.longitude - first, 360.0)) }
}

/** A part of the world, in degrees. */
data class RouteBox(val south: Double, val west: Double, val north: Double, val east: Double)

/** About 200 metres. A route that stays closer together, on a track or a tennis court, still has the streets around it. */
private const val LEAST_DEGREES = 0.002

/** The part of the world [line] is in, once it is [inOnePiece]. */
fun routeBox(line: List<RoutePoint>): RouteBox {
    fun ends(at: List<Double>): Pair<Double, Double> {
        val middle = (at.min() + at.max()) / 2
        val half = maxOf(at.max() - at.min(), LEAST_DEGREES) / 2
        return middle - half to middle + half
    }
    val (south, north) = ends(line.map { it.latitude })
    val (west, east) = ends(line.map { it.longitude })
    return RouteBox(south.coerceAtLeast(-90.0), west, north.coerceAtMost(90.0), east)
}

/**
 * [points] in a space of [width] by [height], north up: as large as fits, in the middle, and as wide
 * for its height as it is on the ground. A route that goes nowhere is one spot in the middle.
 */
fun fitRoute(points: List<RoutePoint>, width: Float, height: Float): List<Offset> {
    if (points.isEmpty()) return emptyList()
    val start = points.first()
    val easts = points.inOnePiece().map { (it.longitude - start.longitude) * cos(Math.toRadians(start.latitude)) }
    val norths = points.map { it.latitude }
    val (west, east) = easts.min() to easts.max()
    val (south, north) = norths.min() to norths.max()
    val scales = listOfNotNull(
        (width / (east - west)).takeIf { east > west },
        (height / (north - south)).takeIf { north > south },
    )
    val scale = scales.minOrNull() ?: 0.0
    return points.indices.map { index ->
        Offset(
            (width / 2 + (easts[index] - (west + east) / 2) * scale).toFloat(),
            (height / 2 - (norths[index] - (south + north) / 2) * scale).toFloat(),
        )
    }
}

/** The heart rate as the pieces of its line: a new one after every gap. */
fun HeartRate.runs(): List<List<Beat>> = buildList<MutableList<Beat>> {
    for (beat in beats) {
        val run = lastOrNull()
        if (run != null && beat.atSeconds - run.last().atSeconds < 2 * everySeconds) run.add(beat) else add(mutableListOf(beat))
    }
}

/** The scale of the heart rate's own line, or null without one. */
fun HeartRate.scale(): ChartScale? = chartScale(beats.map { ChartPoint("", "", it.bpm) }, zeroBased = false)

/** Which part of [scale] each zone takes, 0 at the bottom to 1 at the top; a zone that lies outside it is not there. */
fun zoneBands(bounds: ZoneBounds, scale: ChartScale): Map<Zone, ClosedFloatingPointRange<Float>> {
    val edges = listOf(scale.min, bounds.moderate, bounds.vigorous, bounds.peak, scale.max).map { scale.at(it).coerceIn(0f, 1f) }
    return Zone.entries.mapIndexedNotNull { index, zone ->
        (edges[index]..edges[index + 1]).takeIf { it.endInclusive > it.start }?.let { zone to it }
    }.toMap()
}

/** How tall the bar of each earlier one is, as a share of the tallest: that is always the most, or for a pace the fastest. */
fun barHeights(values: List<Double?>, lowerIsBetter: Boolean): List<Float?> {
    val there = values.filterNotNull().filter { it > 0 }
    val best = (if (lowerIsBetter) there.minOrNull() else there.maxOrNull()) ?: return values.map { null }
    return values.map { value ->
        if (value == null || value <= 0) null else (if (lowerIsBetter) best / value else value / best).toFloat()
    }
}
