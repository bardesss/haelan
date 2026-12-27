package com.haelan.android.bodyage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BodyAgeGeometryTest {

    private val chart = ageChart(BodyAgeAnswers.full.months)!!

    @Test
    fun `the chart is the last year, from the same month a year before`() {
        assertEquals("2025-08-31", chart.slots.first().date)
        assertEquals(AgeSlot("2026-08-20", 40.6, 42.4), chart.slots.last())
        assertEquals(13, chart.slots.size)
    }

    @Test
    fun `a month without a body age is a gap`() {
        assertEquals(AgeSlot("2025-12-31", null, null), chart.slots[4])
        assertEquals(12, chart.slots.count { it.bodyAge != null })
    }

    @Test
    fun `both ages fit in the chart`() {
        // Ages of 38.9 to 42.1 beside calendar ages up to 42.4.
        for (slot in chart.slots) for (age in listOfNotNull(slot.bodyAge, slot.calendarAge)) assertTrue("$age", chart.scale.at(age) in 0f..1f)
        assertTrue(chart.scale.max > 42.4)
        assertEquals("the lowest body age and the highest calendar age", listOf(38.9, 42.4), chart.marks)
    }

    @Test
    fun `somebody who began this year has a chart from then on, and one month is no chart`() {
        val months = BodyAgeAnswers.full.months
        assertEquals(listOf("2026-07-31", "2026-08-20"), ageChart(months.takeLast(2))!!.slots.map { it.date })
        assertNull(ageChart(BodyAgeAnswers.newcomer.months))
        assertNull(ageChart(emptyList()))
        assertNull("the month before is over a year ago", ageChart(listOf(months.first(), months.last())))
    }

    @Test
    fun `fewer years go left and more go right, on one scale, and the largest fills its half`() {
        fun bars(vararg years: Double) = yearBars(years.map { Factor(FactorKey.STRENGTH, 1.0, it) })
        assertEquals(listOf(0f..0.5f, 0.5f..0.75f, 0.375f..0.5f, 0.5f..0.5f), bars(-2.4, 1.2, -0.6, 0.0))
        assertEquals("a tenth of a year stays small", 0.55f, bars(0.1).single().endInclusive, 0.001f)
        assertEquals(0, bars().size)
    }
}
