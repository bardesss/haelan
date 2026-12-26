package com.haelan.android.weight

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WeightGeometryTest {

    private val month = WeightAnswers.month

    @Test
    fun `a period has its weigh-ins on their days, and one line through them`() {
        val chart = weightChart(month, all = false)!!
        assertEquals("2026-07-22" to "2026-08-20", chart.from to chart.to)
        assertEquals(DayValue("2026-07-23", 84_500.0), chart.circles.first())
        assertEquals("the line is the smoothed weight", listOf(DayValue("2026-07-23", 84_400.0)), chart.lines.map { it.first() })
        assertEquals(14, chart.lines.single().size)
    }

    @Test
    fun `an excluded weigh-in is not drawn`() {
        val chart = weightChart(month, all = false)!!
        assertTrue(chart.circles.none { it.date == "2026-08-10" })
        // The figures can still be catching up with an exclusion that was just made.
        val late = weightChart(month.copy(excluded = setOf("2026-08-20")), all = false)!!
        assertEquals("2026-08-18", late.circles.last().date)
    }

    @Test
    fun `one weigh-in draws a circle and no line`() {
        val once = WeightAnswers.page("two-days-12months.json") {
            val weight = getJSONObject("weight")
            weight.put("points", JSONArray().put(weight.getJSONArray("points").getJSONObject(0)))
        }
        val chart = weightChart(once, all = false)!!
        assertEquals(1, chart.circles.size)
        assertEquals(emptyList<List<DayValue>>(), chart.lines)
        assertNull(weightChart(month.copy(weight = null), all = false))
    }

    @Test
    fun `the line does not cross ten weeks without a weigh-in`() {
        val lines = weightChart(WeightAnswers.year, all = false)!!.lines
        assertEquals(listOf("2025-08-21" to "2025-11-21", "2026-02-03" to "2026-08-20"), lines.map { it.first().date to it.last().date })
    }

    @Test
    fun `somebody who has just begun sees their own days and no empty year`() {
        val chart = weightChart(WeightAnswers.newcomer, all = false)!!
        assertEquals("2026-08-19" to "2026-08-20", chart.from to chart.to)
        assertEquals("one month is no chart of months", chart, weightChart(WeightAnswers.newcomer, all = true))
        assertEquals("somebody who weighed before keeps the whole period", "2025-08-21", weightChart(WeightAnswers.year, all = false)!!.from)
    }

    @Test
    fun `all years are the months, broken where one is missing`() {
        val chart = weightChart(month, all = true)!!
        assertEquals("2024-08-15" to "2026-08-15", chart.from to chart.to)
        assertEquals(emptyList<DayValue>(), chart.circles)
        assertEquals(listOf("2025-11-15", "2026-08-15"), chart.lines.map { it.last().date })
        assertEquals(DayValue("2024-08-15", 92_600.0), chart.lines.first().first())
        assertTrue(chart.months)
        assertFalse(weightChart(month, all = false)!!.months)
        val before = weightChart(month.copy(weight = null, months = listOf(WeightMonth("2025-01", 80_000.0))), all = true)!!
        assertEquals("a single month from before the period", listOf(DayValue("2025-01-15", 80_000.0)), before.dots)
        val alone = month.copy(months = listOf("2025-01", "2025-03", "2025-04").map { WeightMonth(it, 80_000.0) })
        assertEquals("a month between two others missing is a dot", listOf("2025-01-15"), weightChart(alone, all = true)!!.dots.map { it.date })
    }

    @Test
    fun `a day has its place between the first and the last`() {
        assertEquals(0f, dayAt("2026-08-01", "2026-08-01", "2026-08-11"), 0f)
        assertEquals(0.3f, dayAt("2026-08-04", "2026-08-01", "2026-08-11"), 0.0001f)
        assertEquals(1f, dayAt("2026-08-11", "2026-08-01", "2026-08-11"), 0f)
        assertEquals("one day is in the middle", 0.5f, dayAt("2026-08-01", "2026-08-01", "2026-08-01"), 0f)
    }

    @Test
    fun `the axis has round numbers around every value`() {
        assertEquals(WeightAxis(listOf(83.5, 84.0, 84.5, 85.0), 1), weightAxis(listOf(83.6, 84.9)))
        assertEquals(WeightAxis(listOf(80.0, 85.0, 90.0, 95.0), 0), weightAxis(listOf(83.6, 92.6)))
        val constant = weightAxis(listOf(84.0))
        assertEquals("a constant weight is in the middle", 0.5f, constant.at(84.0), 0.0001f)
        assertEquals(1.0, constant.ticks.last() - constant.ticks.first(), 0.0001)
        for (low in 400..1200 step 7) for (wide in listOf(0, 3, 14, 90, 480)) {
            val axis = weightAxis(listOf(low / 10.0, (low + wide) / 10.0))
            assertTrue("$axis", axis.ticks.size in 2..4 && axis.at(low / 10.0) >= 0f && axis.at((low + wide) / 10.0) <= 1f)
            assertFalse("$axis", axis.decimals == 0 && axis.ticks.any { it % 1 != 0.0 })
        }
    }
}
