package com.haelan.android.ui.geometry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChartGeometryTest {

    private fun points(vararg values: Double?) = values.mapIndexed { index, value -> "2026-09-%02d".format(index + 1).let { ChartPoint(it, it, value) } }

    private fun ChartPoint.usual(low: Double, high: Double) = copy(low = low, high = high)

    @Test
    fun `nearestPoint skips a day without a value`() {
        val points = points(1.0, null, 3.0, null)
        // Columns of 25: the finger is on the second and on the last, both without a value.
        assertEquals(0, nearestPoint(points, 30f, 100f))
        assertEquals(2, nearestPoint(points, 45f, 100f))
        assertEquals(2, nearestPoint(points, 99f, 100f))
    }

    @Test
    fun `nearestPoint holds on past both ends`() {
        val points = points(1.0, 2.0, 3.0)
        assertEquals(0, nearestPoint(points, -50f, 90f))
        assertEquals(2, nearestPoint(points, 500f, 90f))
    }

    @Test
    fun `a chart of one point draws`() {
        val one = points(6.0)
        assertEquals(50f, columnMiddle(0, 1, 100f), 0.001f)
        assertEquals(0, nearestPoint(one, 3f, 100f))
        assertEquals(listOf(listOf(0)), lineRuns(one))
        assertEquals(0.5f, chartScale(one, zeroBased = false)!!.at(6.0), 0.001f)
        assertEquals(1f, chartScale(one, zeroBased = true)!!.at(6.0), 0.001f)
    }

    @Test
    fun `a chart without values draws nothing and does not throw`() {
        for (empty in listOf(emptyList(), points(null, null).map { it.usual(1.0, 2.0) })) {
            assertNull(chartScale(empty, zeroBased = false))
            assertNull(chartScale(empty, zeroBased = true))
            assertNull(nearestPoint(empty, 10f, 100f))
            assertEquals(emptyList<List<Int>>(), lineRuns(empty))
        }
        assertNull(nearestPoint(points(1.0), 0f, 0f))
        assertNull(stackTop(emptyList()))
        assertNull(stackTop(listOf(StackedPoint("2026-09-01", "2026-09-01", listOf(null, 0.0)))))
    }

    @Test
    fun `the scale holds the usual range as well as the values`() {
        val scale = chartScale(points(50.0, 60.0).map { it.usual(40.0, 90.0) }, zeroBased = false)!!
        assertTrue(scale.min < 40.0 && scale.max > 90.0)
        assertEquals(ChartScale(0.0, 90.0), chartScale(points(50.0, 60.0).map { it.usual(40.0, 90.0) }, zeroBased = true))
    }

    @Test
    fun `bars start at nothing, under and over it, and a week of nothing is flat`() {
        assertEquals(ChartScale(0.0, 80.0), chartScale(points(50.0, 80.0), zeroBased = true))
        assertEquals(ChartScale(-20.0, 30.0), chartScale(points(-20.0, 30.0), zeroBased = true))
        assertEquals(0f, chartScale(points(0.0, 0.0), zeroBased = true)!!.at(0.0), 0f)
    }

    @Test
    fun `a line breaks at a day without a value`() {
        assertEquals(listOf(listOf(0, 1), listOf(3), listOf(5)), lineRuns(points(1.0, 2.0, null, 4.0, null, 6.0)))
    }

    @Test
    fun `neighbours with one usual range share its area`() {
        val points = points(1.0, 2.0, 3.0, 4.0, 5.0)
        val usual = listOf(points[0].usual(1.0, 2.0), points[1].usual(1.0, 2.0), points[2], points[3].usual(1.0, 2.0), points[4].usual(1.0, 3.0))
        assertEquals(listOf(ChartBand(0, 1, 1.0, 2.0), ChartBand(3, 3, 1.0, 2.0), ChartBand(4, 4, 1.0, 3.0)), bands(usual))
    }

    @Test
    fun `a step of a screen reader crosses a gap and stops at the ends`() {
        val points = points(null, 2.0, null, null, 5.0, null)
        assertEquals(4, stepTo(points, 1, 2))
        assertEquals(1, stepTo(points, 4, 3))
        assertEquals(4, stepTo(points, 4, 5))
        assertEquals(1, stepTo(points, 1, 0))
    }

    @Test
    fun `the parts of a bar stand on each other, a missing one takes no room`() {
        val bars = listOf(StackedPoint("a", "a", listOf(20.0, null, 30.0)), StackedPoint("b", "b", listOf(50.0, 25.0, 25.0)))
        assertEquals(100.0, stackTop(bars)!!, 0.0)
        assertEquals(listOf(0f..0.2f, null, 0.2f..0.5f), stack(bars[0].parts, 100.0))
        assertEquals(listOf(0f..0.5f, 0.5f..0.75f, 0.75f..1f), stack(bars[1].parts, 100.0))
    }

    @Test
    fun `somebody with a few days sees those days instead of empty weeks`() {
        val empty = points(null, null)
        val days = points(null, null, 4.0, null, 6.0, null)
        assertEquals(days.subList(2, 5), weeksOrDays(empty, days))
        assertEquals("one full week is enough to draw weeks", points(null, 5.0), weeksOrDays(points(null, 5.0), days))
        assertEquals("nothing at all stays empty weeks", empty, weeksOrDays(empty, points(null, null, null)))
        assertEquals(empty, weeksOrDays(empty, emptyList()))
    }
}
