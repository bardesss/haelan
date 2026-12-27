package com.haelan.android.logbook

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The last four weeks as the server sends them (apps/server/test/android-logbook-fixture.test.ts), and the rows of their picture. */
class LogbookPageTest {

    private val overview = LogbookOverview.parse(logbookFixture("overview"))

    @Test
    fun `the four weeks have their moods, counts and the trip that began before them`() {
        assertEquals("2026-09-06", overview.today)
        assertEquals(63, overview.loggedDays)
        assertEquals(28, overview.days.size)
        assertEquals(LogbookDay("2026-09-05", 3, mapOf("caffeine" to 2, "alcohol" to 1)), overview.days[26])
        assertNull("no mood given", overview.days[5].mood)
        assertEquals(listOf(LogbookSpan("travel", "2026-08-10", "2026-08-13", earlier = true)), overview.spans)
        assertEquals(LogbookKind("travel", 0, "2026-08-07"), overview.kinds.first())
        assertEquals(LogbookKind("caffeine", 42, null), overview.kinds[2])
    }

    @Test
    fun `the moods come first, a better one higher`() {
        val moods = overview.rows().first()
        assertNull(moods.kind)
        assertEquals(25, moods.dots.size)
        assertEquals("2 of 5", LogbookDot(3, depth = 0.75f), moods.dots[3])
        assertEquals("4 of 5", LogbookDot(27, depth = 0.25f), moods.dots.last())
    }

    @Test
    fun `a day with more than one has a bigger dot`() {
        val caffeine = overview.rows().single { it.kind?.kind == "caffeine" }
        assertEquals(listOf(LogbookDot(26, big = true), LogbookDot(27, big = false)), caffeine.dots.takeLast(2))
        assertEquals(listOf(LogbookDot(17)), overview.rows().single { it.kind?.kind == "sauna" }.dots)
    }

    @Test
    fun `something that lasted is a line over its days`() {
        val travel = overview.rows().single { it.kind?.kind == "travel" }
        assertEquals(listOf(LogbookLine(0..3, earlier = true)), travel.lines)
        assertEquals(emptyList<LogbookDot>(), travel.dots)
    }

    @Test
    fun `there are four kinds at most, the first ones the server gives`() {
        val many = overview.copy(kinds = (1..7).map { LogbookKind("kind $it", 1, null) })
        assertEquals(listOf(null, "kind 1", "kind 2", "kind 3", "kind 4"), many.rows().map { it.kind?.kind })
    }

    @Test
    fun `weeks without anything have no rows, and no row for the moods without a mood`() {
        val quiet = LogbookOverview.parse(logbookFixture("quiet-overview"))
        assertEquals("a kind of the weeks before", listOf(LogbookKind("caffeine", 0, null)), quiet.kinds)
        assertEquals(emptyList<LogbookRow>(), quiet.rows())
        assertEquals(emptyList<LogbookRow>(), LogbookOverview.parse(logbookFixture("empty-overview")).rows())
        val noMoods = overview.copy(days = overview.days.map { it.copy(mood = null) })
        assertEquals(overview.kinds, noMoods.rows().map { it.kind })
    }

    @Test
    fun `a day has the key the server knows it by`() {
        assertEquals("quick-log/day/2026-09-05", dayLogKey("2026-09-05").path)
        assertEquals("logbook/overview", LOGBOOK.path)
    }
}

internal fun logbookFixture(name: String): String =
    checkNotNull(LogbookPageTest::class.java.getResource("/logbook/$name.json")) { "no fixture $name" }.readText()
