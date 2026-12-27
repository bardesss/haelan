package com.haelan.android.ui

import com.haelan.android.glance.GlanceBaseline
import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.glance.GlanceStripDay
import com.haelan.android.pages.DayFigure
import com.haelan.android.pages.PeriodFigure
import com.haelan.android.pages.PeriodPoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PeriodChartsTest {

    private val usual = GlanceBaseline(420.0, 390.0, 450.0, thin = false)

    private fun point(from: String, value: Double?, to: String = from) = PeriodPoint(from, to, value, usual, GlanceStanding.BELOW, GlanceJudgement.WORSE)

    private val days = listOf(null, 400.0, null, 380.0, null).mapIndexed { index, value -> point("2026-08-1$index", value) }

    private fun figure(weekly: List<PeriodPoint>?) =
        PeriodFigure("sleep_asleep_minutes", "minutes", 0, 390.0, null, null, null, null, days, weekly)

    @Test
    fun `a period without weeks is drawn by all its days`() {
        assertEquals(days.map { it.from to it.value }, figure(weekly = null).points().map { it.from to it.value })
    }

    @Test
    fun `a period with weeks is drawn by those`() {
        val weeks = listOf(point("2026-08-03", null, "2026-08-09"), point("2026-08-10", 390.0, "2026-08-16"))
        assertEquals(weeks.map { it.from to it.to }, figure(weeks).points().map { it.from to it.to })
    }

    @Test
    fun `weeks without any value make way for the days there are`() {
        val weeks = listOf(point("2026-08-10", null, "2026-08-16"))
        assertEquals(listOf("2026-08-11", "2026-08-12", "2026-08-13"), figure(weeks).points().map { it.from })
    }

    @Test
    fun `a chart keeps the server's verdict and usual range on each point`() {
        val chart = figure(weekly = null).chart("Time asleep", zeroBased = true)
        assertEquals("Time asleep" to 390.0, chart.title to chart.average)
        assertTrue(chart.zeroBased)
        val point = chart.points[3]
        assertEquals(listOf(380.0, 390.0, 450.0), listOf(point.value, point.low, point.high))
        assertEquals(GlanceStanding.BELOW to GlanceJudgement.WORSE, point.standing to point.judged)
    }

    @Test
    fun `the week beside a figure is its strip`() {
        val strip = listOf(GlanceStripDay("2026-08-19", null, null, null), GlanceStripDay("2026-08-20", 400.0, usual, GlanceStanding.WITHIN))
        val week = DayFigure("steps", 400.0, "count", 0, usual, null, null, strip).week("Steps")
        assertEquals(listOf("2026-08-19" to null, "2026-08-20" to 400.0), week.points.map { it.from to it.value })
        assertTrue("without the band behind it", week.points.all { it.low == null })
    }
}
