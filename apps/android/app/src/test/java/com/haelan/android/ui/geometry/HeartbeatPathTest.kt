package com.haelan.android.ui.geometry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HeartbeatPathTest {

    private val pulse = corners(HeartbeatPath.PULSE).single()

    @Test
    fun `the paths are the mark, two stems and a crossbar from one to the other`() {
        assertEquals(
            listOf(listOf(PathPoint(5f, 4f), PathPoint(5f, 20f)), listOf(PathPoint(19f, 4f), PathPoint(19f, 20f))),
            corners(HeartbeatPath.STEMS),
        )
        assertEquals(PathPoint(5f, 12f), pulse.first())
        assertEquals(19f, pulse.last().x, 0f)
        assertEquals(12f, pulse.last().y, 0.001f)
        assertEquals(7, pulse.size)
        // The top and the bottom of the beat.
        assertEquals(7.3f, pulse.minOf { it.y }, 0.001f)
        assertEquals(15.9f, pulse.maxOf { it.y }, 0.001f)
    }

    @Test
    fun `a stretch keeps the corners inside it and cuts between them`() {
        val line = listOf(PathPoint(0f, 0f), PathPoint(10f, 0f), PathPoint(10f, 10f))
        assertEquals(listOf(PathPoint(5f, 0f), PathPoint(10f, 0f), PathPoint(10f, 5f)), stretch(line, 0.25f, 0.75f))
        assertEquals(line, stretch(line, -1f, 2f))
        assertEquals(listOf(PathPoint(10f, 2f), PathPoint(10f, 4f)), stretch(line, 0.6f, 0.7f))
    }

    @Test
    fun `a stretch before or after the line is nothing`() {
        assertEquals(emptyList<PathPoint>(), stretch(pulse, -0.5f, 0f))
        assertEquals(emptyList<PathPoint>(), stretch(pulse, 1f, 1.4f))
    }

    @Test
    fun `the bright stretch comes in at the start and is gone at the end of a beat`() {
        for (bright in listOf(::brightOnLine, ::brightOnMark)) {
            assertEquals(0f, bright(0f).endInclusive, 0.001f)
            assertEquals(1f, bright(1f).start, 0.001f)
        }
        // The mark rests for the last quarter of a beat, the long line does not.
        assertEquals(1f, brightOnMark(0.75f).start, 0.001f)
        assertTrue(brightOnLine(0.75f).start < 0.8f)
    }

    @Test
    fun `the mark thumps once, highest at 58 percent`() {
        assertEquals(1f, thump(0f), 0f)
        assertEquals(1f, thump(0.5f), 0f)
        assertEquals(1.09f, thump(0.58f), 0.0001f)
        assertEquals(1f, thump(0.72f), 0f)
        assertTrue(thump(0.54f) in 1.01f..1.089f)
        assertTrue(thump(0.65f) in 1.001f..1.08f)
    }
}
