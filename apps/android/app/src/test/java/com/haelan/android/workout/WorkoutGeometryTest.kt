package com.haelan.android.workout

import androidx.compose.ui.geometry.Offset
import com.haelan.android.ui.geometry.ChartScale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.roundToInt

class WorkoutGeometryTest {

    private fun fit(vararg points: Pair<Double, Double>) = fitRoute(points.map { (latitude, longitude) -> RoutePoint(latitude, longitude) }, 300f, 100f)

    /** To the nearest point of the screen. */
    private fun List<Offset>.spots() = map { it.x.roundToInt() to it.y.roundToInt() }

    @Test
    fun `a route fills its card with north at the top`() {
        // On the equator a degree is as long either way: a square of 100 in the middle of 300.
        val square = fit(0.0 to 0.0, 0.01 to 0.0, 0.01 to 0.01, 0.0 to 0.01)
        assertEquals(listOf(100 to 100, 100 to 0, 200 to 0, 200 to 100), square.spots())
    }

    @Test
    fun `a route is as wide for its height as it is on the ground`() {
        // At 60 degrees north a degree east is half as long as a degree north.
        val points = fit(60.0 to 5.0, 60.01 to 5.02)
        assertEquals(100f, points[1].x - points[0].x, 0.1f)
        assertEquals(100f, points[0].y - points[1].y, 0.1f)
    }

    @Test
    fun `a route along one street fits without dividing by zero`() {
        assertEquals(listOf(0 to 50, 300 to 50), fit(0.0 to 4.0, 0.0 to 4.01).spots())
        assertEquals(listOf(150 to 100, 150 to 0), fit(52.0 to 4.0, 52.01 to 4.0).spots())
        assertEquals("standing still", listOf(150 to 50, 150 to 50), fit(52.0 to 4.0, 52.0 to 4.0).spots())
        assertTrue(fit().isEmpty())
    }

    @Test
    fun `a route over the date line stays in one piece`() {
        val points = fit(0.0 to 179.99, 0.0 to -179.99)
        assertEquals(0f, points[0].x, 0.1f)
        assertEquals(300f, points[1].x, 0.1f)
        val halfway = fit(0.0 to 179.99, 0.0 to 180.0, 0.0 to -179.99)
        assertEquals(150f, halfway[1].x, 0.1f)
    }

    @Test
    fun `a gap in the heart rate breaks its line`() {
        val line = HeartRate(60, listOf(Beat(0, 90.0), Beat(30, 95.0), Beat(90, 99.0), Beat(210, 110.0)))
        assertEquals(listOf(listOf(0, 30, 90), listOf(210)), line.runs().map { run -> run.map { it.atSeconds } })
        // Five and six minutes in turn is a device that takes its time, and no reading is missing.
        assertEquals(1, HeartRate(300, listOf(Beat(0, 90.0), Beat(300, 95.0), Beat(660, 99.0), Beat(960, 98.0))).runs().size)
        // The walk's watch sat loose for two minutes.
        assertEquals(listOf(20, 14), WorkoutPage.parse(answer("walk")).heartRate!!.runs().map { it.size })
    }

    @Test
    fun `only the zones the line comes near are shaded`() {
        val bounds = ZoneBounds(110.0, 140.0, 160.0)
        assertEquals(
            mapOf(Zone.LIGHT to 0f..0.25f, Zone.MODERATE to 0.25f..1f),
            zoneBands(bounds, ChartScale(100.0, 140.0)),
        )
        assertEquals(setOf(Zone.MODERATE), zoneBands(bounds, ChartScale(112.0, 130.0)).keys)
        assertEquals(1f, zoneBands(bounds, ChartScale(100.0, 200.0)).getValue(Zone.PEAK).endInclusive, 0f)
    }

    @Test
    fun `the fastest pace and the longest time are the tallest bar`() {
        assertEquals(listOf(0.5f, 1f, null), barHeights(listOf(600.0, 300.0, null), lowerIsBetter = true))
        assertEquals(listOf(1f, 0.5f, null), barHeights(listOf(600.0, 300.0, 0.0), lowerIsBetter = false))
        assertNull(barHeights(listOf(null), lowerIsBetter = true).single())
    }
}
