package com.haelan.android.records

import org.junit.Assert.assertEquals
import org.junit.Test

class RecordStepsTest {

    private val history = listOf(Mark("2026-08-01", 100.0), Mark("2026-08-06", 150.0), Mark("2026-08-09", 200.0))

    @Test
    fun `it is level until the day a best was beaten, and on to today`() {
        assertEquals(
            listOf(Corner(0f, 0f), Corner(0.5f, 0f), Corner(0.5f, 0.5f), Corner(0.8f, 0.5f), Corner(0.8f, 1f), Corner(1f, 1f)),
            recordSteps(history, lower = false, today = "2026-08-11"),
        )
    }

    @Test
    fun `a faster time is a step up as well`() {
        val faster = listOf(Mark("2026-08-01", 300.0), Mark("2026-08-06", 280.0))
        assertEquals(
            listOf(Corner(0f, 0f), Corner(0.5f, 0f), Corner(0.5f, 1f), Corner(1f, 1f)),
            recordSteps(faster, lower = true, today = "2026-08-11"),
        )
    }

    @Test
    fun `a first best of today stands at the end, and none is no line`() {
        assertEquals(listOf(Corner(1f, 0.5f), Corner(1f, 0.5f)), recordSteps(history.take(1), lower = false, today = "2026-08-01"))
        assertEquals(emptyList<Corner>(), recordSteps(emptyList(), lower = false, today = "2026-08-01"))
    }

    @Test
    fun `a record of tomorrow, after a flight west, stays on the line`() {
        assertEquals(1f, recordSteps(history, lower = false, today = "2026-08-08").maxOf { it.across })
    }
}
