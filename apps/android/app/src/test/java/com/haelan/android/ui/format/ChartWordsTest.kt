package com.haelan.android.ui.format

import com.haelan.android.R
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.ui.CHART_STRING_IDS
import com.haelan.android.ui.geometry.ChartData
import com.haelan.android.ui.geometry.ChartPoint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate
import java.util.Locale

class ChartWordsTest {

    private val en = ChartWords(ENGLISH, Locale.ENGLISH)
    private val nl = ChartWords(DUTCH, DUTCH_LOCALE)

    private fun days(first: String, count: Int) = (0 until count).map { LocalDate.parse(first).plusDays(it.toLong()).toString() }.map { it to it }

    private fun data(metric: String, unit: String, vararg values: Double?) = ChartData(
        "Title", metric, unit, 0, days("2026-08-31", values.size).mapIndexed { index, (day, _) -> ChartPoint(day, day, values[index]) }, null, true,
    )

    @Test
    fun `a week has a letter under each day, from whatever day it starts`() {
        assertEquals(listOf("M", "T", "W", "T", "F", "S", "S"), en.axis(days("2026-08-31", 7)))
        assertEquals(listOf("D", "V", "Z"), nl.axis(days("2026-09-03", 3)))
    }

    @Test
    fun `anything longer has its first and last date`() {
        assertEquals(listOf("Aug 8", "Sep 6"), en.axis(days("2026-08-08", 30)))
        assertEquals(listOf("8 aug", "6 sep"), nl.axis(days("2026-08-08", 30)))
    }

    @Test
    fun `twelve months name the year, or both ends would read the same`() {
        val weeks = (0L until 52).map { LocalDate.parse("2025-09-07").plusWeeks(it) }.map { "$it" to "${it.plusDays(6)}" }
        assertEquals(listOf("Sep 2025", "Sep 2026"), en.axis(weeks))
        assertEquals(listOf("sep 2025", "sep 2026"), nl.axis(weeks))
    }

    @Test
    fun `a few weeks are not letters, and one day is said once`() {
        assertEquals(listOf("Aug 31", "Sep 13"), en.axis(listOf("2026-08-31" to "2026-09-06", "2026-09-07" to "2026-09-13")))
        assertEquals(listOf("M"), en.axis(days("2026-08-31", 1)))
        assertEquals("days far apart", listOf("Aug 8", "Sep 6"), en.axis(listOf("2026-08-08" to "2026-08-08", "2026-09-06" to "2026-09-06")))
        assertEquals(emptyList<String>(), en.axis(emptyList()))
    }

    @Test
    fun `a reading names its day, a week both ends`() {
        assertEquals("Fri, Sep 4", en.date(ChartPoint("2026-09-04", "2026-09-04", 1.0)))
        assertEquals("31 aug – 6 sep", nl.date(ChartPoint("2026-08-31", "2026-09-06", 1.0)))
    }

    @Test
    fun `the verdict is the server's standing, and none without it`() {
        fun point(standing: GlanceStanding?) = ChartPoint("2026-09-04", "2026-09-04", 1.0, 5.0, 9.0, standing = standing)
        assertEquals("Below your usual", en.verdict(point(GlanceStanding.BELOW), "minutes"))
        assertEquals("Within your usual", en.verdict(point(GlanceStanding.WITHIN), "minutes"))
        assertEquals("Boven je gebruikelijke bereik", nl.verdict(point(GlanceStanding.ABOVE), "bpm"))
        assertEquals("Later than your usual", en.verdict(point(GlanceStanding.ABOVE), "minutes_from_local_midnight"))
        assertEquals("Sneller dan je gebruikelijke tempo", nl.verdict(point(GlanceStanding.BELOW), "seconds_per_km"))
        assertNull(en.verdict(point(null), "minutes"))
    }

    @Test
    fun `a reading that has words of its own is read by them everywhere`() {
        val plain = data("steps", "count", 2.0, null, 3.0, 1.0)
        val own = plain.copy(points = plain.points.map { point -> point.copy(figure = FigureText("${point.value?.toInt()}", "of 5")) })
        assertEquals(FigureText("3", "of 5"), en.figure(own, own.points[2]))
        assertEquals(FigureText("3", "of 5") to FigureText("1", "of 5"), en.highest(own) to en.lowest(own))
        assertEquals("Title, Aug 31 to Sep 3, lowest 1\u00a0of 5, highest 3\u00a0of 5", en.spoken(own))
        assertNull("nothing was measured that day", en.figure(own, own.points[1]))
        assertEquals("3", en.figure(plain, plain.points[2]).toString())
    }

    @Test
    fun `the highest is the longest of a duration and the latest of a clock time`() {
        assertEquals("Longest" to "Shortest", en.extremes(data("sleep_asleep_minutes", "minutes")))
        assertEquals("Highest" to "Lowest", en.extremes(data("active_minutes", "minutes")))
        assertEquals("Laatste" to "Vroegste", nl.extremes(data("sleep_bedtime_minutes", "minutes_from_local_midnight")))
        assertEquals("Open this night", en.open(data("sleep_efficiency", "percent")))
        assertEquals("Open deze dag", nl.open(data("steps", "count")))
    }

    @Test
    fun `a chart is spoken as its dates and what it lies between`() {
        assertEquals("Title, Aug 31 to Sep 2, lowest 4, highest 9", en.spoken(data("steps", "count", 9.0, null, 4.0)))
        assertEquals("Title, 31 aug tot en met 1 sep, laagste 4, hoogste 9", nl.spoken(data("steps", "count", 9.0, 4.0)))
        assertEquals("Title, Aug 31", en.spoken(data("steps", "count", null)))
        assertEquals("Title", en.spoken(data("steps", "count")))
        val months = listOf("2026-01-15" to "2026-01-15", "2026-08-15" to "2026-08-15")
        assertEquals(listOf("Jan 2026", "Aug 2026"), en.ends("2026-01-15", "2026-08-15", months = true))
        assertEquals("one day is a date, not a letter", listOf("Aug 20"), en.ends("2026-08-20", "2026-08-20"))
        assertEquals("so does a chart of months", "Title, Jan 2026 to Aug 2026", en.spokenDates("Title", months, months = true))
        assertEquals("a year names its months", "Title, Sep 2025 to Sep 2026", en.spokenDates("Title", listOf("2025-09-07" to "2025-09-13", "2026-08-31" to "2026-09-06")))
    }

    @Test
    fun `every word has the resource of its own name, in both languages`() {
        val wrong = CHART_STRING_IDS.filter { (key, id) -> R.string::class.java.getField(key).getInt(null) != id || !ENGLISH.has(key) || !DUTCH.has(key) }
        assertEquals(emptySet<String>(), wrong.keys)
    }
}
