package com.haelan.android.ui.geometry

import com.haelan.android.app.Span
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WindowsTest {

    @Test
    fun `a swipe moves one whole window`() {
        fun back(span: Span) = windowAt("2026-09-06", "2026-09-06", span, -1)
        assertEquals("2026-09-05", back(Span.DAY))
        assertEquals("2026-08-30", back(Span.DAYS_7))
        assertEquals("2026-08-07", back(Span.DAYS_30))
        assertEquals("2026-06-08", back(Span.DAYS_90))
        assertEquals("2025-09-06", back(Span.MONTHS_12))
    }

    @Test
    fun `a window never passes today`() {
        for (span in Span.entries) for (anchor in listOf("2026-09-06", "2026-09-05", "2026-08-01", "2023-01-31")) {
            val ahead = windowsAhead(anchor, "2026-09-06", span)
            assertEquals("$span from $anchor", "2026-09-06", windowAt(anchor, "2026-09-06", span, ahead))
            if (ahead > 0) assertTrue("$span from $anchor has a page too many", windowAt(anchor, "2026-09-06", span, ahead - 1) < "2026-09-06")
            assertEquals("2026-09-06", windowAt(anchor, "2026-09-06", span, ahead + 5))
        }
    }

    @Test
    fun `an anchor after today has nowhere to go but today`() {
        assertEquals(0, windowsAhead("2026-09-08", "2026-09-06", Span.DAYS_7))
        assertEquals("2026-09-06", windowAt("2026-09-08", "2026-09-06", Span.DAYS_7, 0))
    }

    @Test
    fun `a leap day comes back to itself`() {
        assertEquals("2023-02-28", windowAt("2024-02-29", "2026-09-06", Span.MONTHS_12, -1))
        assertEquals("2020-02-29", windowAt("2024-02-29", "2026-09-06", Span.MONTHS_12, -4))
    }
}
