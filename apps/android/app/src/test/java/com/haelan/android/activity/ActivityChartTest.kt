package com.haelan.android.activity

import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceParser
import com.haelan.android.pages.PageState
import com.haelan.android.pages.PageState.Problem
import com.haelan.android.ui.chart
import com.haelan.android.ui.chartPart
import com.haelan.android.ui.geometry.ChartData
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the page's charts are drawn from, and a day made of two answers. */
class ActivityChartTest {

    private fun period(name: String) = ActivityPeriod.parse(answer(name))

    @Test
    fun `a month is drawn by days with their usual range, a year by weeks`() {
        val month = period("30days").steps.chart("Steps", zeroBased = true)
        assertEquals(29, month.points.size)
        val last = month.points.last()
        assertEquals("2026-09-05" to 10_320.0, last.from to last.value)
        assertEquals(6517.0 to 10_007.0, last.low to last.high)
        assertEquals(GlanceJudgement.BETTER, last.judged)
        assertEquals(8518.0, month.average!!, 0.0)
        assertEquals(52, period("12months").steps.chart("Steps", zeroBased = true).points.size)
    }

    @Test
    fun `a year in which no week has a value shows the days that have one`() {
        val points = period("two-days-12months").steps.chart("Steps", zeroBased = true).points
        assertEquals(listOf("2026-09-05" to 6400.0), points.map { it.from to it.value })
        val distance = chartOf(period("two-days-12months"), "distance", "Distance")!!
        assertEquals(listOf("2026-09-05" to 4_600_000.0), distance.points.map { it.from to it.value })
    }

    @Test
    fun `a week's average does not stand under a chart of days`() {
        assertNull(chartOf(period("30days"), "active_minutes", "Active minutes")!!.average)
        assertEquals(392.0, chartOf(period("12months"), "active_minutes", "Active minutes")!!.average!!, 0.0)
        assertEquals(6_027_528.0, chartOf(period("30days"), "distance", "Distance")!!.average!!, 0.0)
    }

    @Test
    fun `a year in which no week has a value and no day is sent has nothing to open`() {
        val active = period("12months").figure("active_minutes")!!
        assertTrue(active.hasPoints())
        assertFalse(active.copy(daily = emptyList(), weekly = active.weekly!!.map { it.copy(value = null) }).hasPoints())
        assertTrue("somebody's first days", period("two-days-12months").figure("distance")!!.hasPoints())
    }

    @Test
    fun `the large chart is a line, scaled to its values`() {
        assertEquals(false, chartOf(period("30days"), "active_minutes", "Active minutes")!!.zeroBased)
    }

    @Test
    fun `a figure the person has none of is no chart`() {
        assertNull(chartOf(period("two-days-30days"), "active_minutes", "Active minutes"))
        assertNull(chartOf(period("30days"), "floors", "Floors"))
    }

    @Test
    fun `a large chart without a value is none, of which an earlier day's copy says nothing`() {
        val year = PageState(period("12months"), 100L, reachable = true, loading = false, problem = null)
        val bare: (ActivityPeriod) -> ChartData? = { read ->
            chartOf(read, "active_minutes", "Active minutes")!!.let { chart -> chart.copy(points = chart.points.map { it.copy(value = null) }) }
        }
        assertEquals(392.0, year.chartPart { chartOf(it, "active_minutes", "Active minutes") }.value!!.average!!, 0.0)
        year.chartPart(bare).let { assertNull(it.value); assertEquals(Problem.Nothing, it.problem) }
        year.copy(reachable = false, older = true).chartPart(bare).let { assertNull(it.value); assertNull(it.problem) }
    }

    private val glance = PageState(GlanceParser.parse(answer("glance-saturday")), 200L, reachable = true, loading = false, problem = null)
    private val day = PageState(ActivityDay.parse(answer("day-saturday")), 100L, reachable = true, loading = false, problem = null)

    @Test
    fun `a day is as old as the older of its answers and reached the server only with both`() {
        val both = both(glance, day.copy(reachable = false))
        assertEquals(glance.value to day.value, both.value)
        assertEquals(100L, both.fetchedAtMs)
        assertEquals(false, both.reachable)
        assertTrue(both(glance, day.copy(loading = true)).loading)
    }

    @Test
    fun `a day is drawn before its second answer, and is only empty once that says so`() {
        val waiting = PageState<ActivityDay>(null, null, reachable = true, loading = true, problem = null)
        assertEquals(glance.value, both(glance, waiting).value!!.first)

        val figures = glance.value!!.day
        val bare = glance.copy(
            value = glance.value!!.copy(
                day = figures.copy(
                    steps = figures.steps.copy(value = null), activeMinutes = figures.activeMinutes.copy(value = null), workouts = emptyList(),
                ),
            ),
        )
        both(bare, waiting).let { assertNull(it.value); assertNull(it.problem) }
        assertEquals(day.value, both(bare, day).value!!.second)
        val nothing = day.copy(value = day.value!!.let { it.copy(distance = it.distance.copy(value = null), energy = it.energy.copy(value = null), zones = null) })
        both(bare, nothing).let { assertNull(it.value); assertEquals(Problem.Nothing, it.problem) }
        // A stored today that is over knows nothing about the new one, until the server has answered.
        val stored = bare.copy(reachable = false)
        assertEquals(Problem.Nothing, both(stored, nothing).problem)
        both(stored, nothing, over = true).let { assertNull(it.value); assertNull(it.problem) }
        assertEquals(Problem.Nothing, both(bare, nothing, over = true).problem)
    }
}
