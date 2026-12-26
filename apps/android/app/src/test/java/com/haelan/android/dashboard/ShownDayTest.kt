package com.haelan.android.dashboard

import com.haelan.android.glance.GlanceNav
import com.haelan.android.glance.GlanceParseException
import com.haelan.android.pages.PageState.Problem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class ShownDayTest {

    private val today = "2026-08-20"

    @Test
    fun `the strip ends today and goes back in whole weeks from there`() {
        val now = (14..20).map { "2026-08-$it" }
        assertEquals(now, stripOf(today, today))
        assertEquals(now, stripOf("2026-08-14", today))
        assertEquals((7..13).map { "2026-08-%02d".format(it) }, stripOf("2026-08-13", today))
        assertEquals(listOf("2026-02-27", "2026-02-28", "2026-03-01"), stripOf("2026-03-01", "2026-03-01").takeLast(3))
    }

    @Test
    fun `a swipe passes over the days without anything`() {
        val nav = GlanceNav(previous = "2026-08-12", next = "2026-08-18")
        assertEquals("2026-08-12", swipedTo("2026-08-15", "2026-08-14", nav, today))
        assertEquals("2026-08-18", swipedTo("2026-08-15", "2026-08-16", nav, today))
        // Not answered yet: the day beside it.
        assertEquals("2026-08-14", swipedTo("2026-08-15", "2026-08-14", null, today))
    }

    @Test
    fun `two quick swipes are not turned back`() {
        val nav = GlanceNav(previous = "2026-08-14", next = "2026-08-16")
        assertEquals("2026-08-13", swipedTo("2026-08-15", "2026-08-13", nav, today))
        assertEquals("2026-08-17", swipedTo("2026-08-15", "2026-08-17", nav, today))
    }

    @Test
    fun `a swipe past the last day ends at today, and before the first where it was`() {
        val alone = GlanceNav(previous = null, next = null)
        assertEquals(today, swipedTo("2026-08-15", "2026-08-16", alone, today))
        assertEquals("2026-08-15", swipedTo("2026-08-15", "2026-08-14", alone, today))
        // Today may have nothing yet, and is still where the days end.
        assertEquals(today, swipedTo("2026-08-19", today, alone, today))
    }

    @Test
    fun `an empty day makes way for the nearest, and one that cannot be asked for today`() {
        assertEquals("2026-08-12", insteadOf(Problem.Nearest("2026-08-12"), today))
        assertEquals(today, insteadOf(Problem.Refused("Too early"), today))
        assertEquals(today, insteadOf(Problem.ServerTooOld, today))
        assertNull(insteadOf(Problem.SignedOut, today))
        assertNull(insteadOf(null, today))
    }

    @Test
    fun `the answer about another day is not that day`() {
        val past = checkNotNull(javaClass.getResourceAsStream("/glance/past-day.json")).bufferedReader().readText()
        assertEquals("2026-08-18", glanceOf("2026-08-18")(past).today)
        assertThrows(GlanceParseException::class.java) { glanceOf("2026-08-17")(past) }
    }
}
