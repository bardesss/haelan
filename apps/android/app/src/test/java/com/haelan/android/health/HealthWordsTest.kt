package com.haelan.android.health

import com.haelan.android.glance.GlanceJudgement
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.pages.DayFigure
import com.haelan.android.ui.RangeValues
import com.haelan.android.ui.format.ChartWords
import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import com.haelan.android.ui.format.FigureText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class HealthWordsTest {

    private val english = HealthWords(ENGLISH, ENGLISH, Locale.ENGLISH)
    private val dutch = HealthWords(DUTCH, DUTCH, DUTCH_LOCALE)

    private val day = HealthDay.parse(answer("day"))
    private val month = HealthPeriod.parse(answer("30days"))
    private val today = "2026-09-06"

    private fun HealthWords.row(vital: DayFigure, day: HealthDay) =
        vital(vital.metric, vital.value!!, vital.unit, vital.precision, day.skinDifference).toString().replace('\u00a0', ' ')

    @Test
    fun `three measured vitals make "of 3"`() {
        val count = HealthDay.parse(answer("three-vitals-day")).count!!
        assertEquals(FigureText("0", "of 3"), english.count(count))
        assertEquals(FigureText("0", "van 3"), dutch.count(count))
    }

    @Test
    fun `every vital has its name and its unit`() {
        assertEquals(
            listOf("Oxygen 94.1 %", "Skin temperature +0.2 °C", "Resting heart rate 46 bpm", "HRV 55 ms", "Breathing 13.6 breaths/min"),
            day.vitals.map { "${english.name(it.metric)} ${english.row(it, day)}" },
        )
        assertEquals(
            listOf("Zuurstof", "Huidtemperatuur", "Rusthartslag", "HRV", "Ademhaling"),
            day.vitals.map { dutch.name(it.metric) },
        )
        assertEquals("Breathing in sleep", english.name("sleep_respiratory_rate"))
        assertEquals("a vital of a later server is still named", "a_later_vital", english.name("a_later_vital"))
    }

    @Test
    fun `a vital has a range to lie in only with the server's verdict`() {
        val oxygen = day.vitals.first()
        assertEquals(RangeValues(94.1, 95.5, 96.5, GlanceJudgement.WORSE, "Below your usual"), english.range(94.1, oxygen.usual, oxygen.standing, oxygen.judged, oxygen.unit))
        // Too few days for a verdict leaves the usual in the answer.
        assertNull(english.range(94.1, oxygen.usual, null, null, oxygen.unit))
        assertNull(english.range(94.1, null, oxygen.standing, null, oxygen.unit))
    }

    @Test
    fun `a chart is of what the period shows, and without an average where days count another rate`() {
        val week = HealthPeriod.parse(answer("asleep-7days"))
        val mixed = checkNotNull(chartOf(week, "sleep_respiratory_rate", english))
        assertEquals("Breathing", mixed.title)
        assertEquals(17.0, mixed.points.last().value!!, 0.0)
        assertNull(mixed.average)
        assertEquals(47.0, chartOf(week, "resting_heart_rate", english)!!.average!!, 0.0)
        assertEquals(13.8, chartOf(month, "respiratory_rate", english)!!.average!!, 0.0)
        assertTrue("a count starts at nothing", chartOf(month, "vitals_outside", english)!!.zeroBased)
        assertNull("none of it was measured", chartOf(week, "sleep_temperature", english))
    }

    @Test
    fun `a day in the chart of the count says of how many, a week stays an average`() {
        val spoken = ChartWords(ENGLISH, Locale.ENGLISH)
        val days = checkNotNull(chartOf(month, "vitals_outside", english))
        assertEquals(FigureText("2", "of 5"), spoken.figure(days, days.points.last()))
        assertEquals(FigureText("2", "van 5"), chartOf(month, "vitals_outside", dutch)!!.points.last().figure)
        val weeks = checkNotNull(chartOf(HealthPeriod.parse(answer("12months")), "vitals_outside", english))
        assertEquals(FigureText("1.6"), spoken.figure(weeks, weeks.points.last()))
        // Twelve months are 52 weeks and a day, and that day is a count again.
        assertEquals(FigureText("1", "of 5"), spoken.figure(weeks, weeks.points.first()))
    }

    @Test
    fun `somebody's first days say of how many over a year too`() {
        val chart = checkNotNull(chartOf(HealthPeriod.parse(answer("first-days-12months")), "vitals_outside", english))
        assertTrue(chart.points.all { it.from == it.to && (it.value == null) == (it.figure == null) })
        assertEquals("of 3", chart.points.last().figure!!.unit)
    }

    @Test
    fun `a stored day that is over is not called today`() {
        assertEquals("Sun, Sep 6 · Outside your usual", english.label(today, null))
        assertEquals("Aug 8 – Sep 6 · Outside your usual", english.label(month.header, null))
        assertEquals("No health readings on Sun, Sep 6", english.nothing(today, null))
    }

    @Test
    fun `skin temperature shows the difference with its sign`() {
        val skin = day.vitals.first { it.metric == "sleep_temperature" }
        assertEquals("+0,2 °C", dutch.row(skin, day))
        assertEquals("-0.3 °C", english.row(skin, day.copy(skinDifference = -0.3)))
        // Without a usual there is no difference, so it is the reading itself.
        assertEquals("34.6 °C", english.row(skin, day.copy(skinDifference = null)))
    }

    @Test
    fun `a day but today is named by its date`() {
        assertEquals("Outside your usual", english.label("2026-09-06", today))
        assertEquals("Sat, Sep 5 · Outside your usual", english.label("2026-09-05", today))
        assertEquals("za 5 sep · Buiten je gebruikelijke bereik", dutch.label("2026-09-05", today))
    }

    @Test
    fun `a period names its dates unless it ends today`() {
        assertEquals("Outside your usual", english.label(month.header, today))
        // Kept from a day ago, it does not end today any more.
        assertEquals("Aug 8 – Sep 6 · Outside your usual", english.label(month.header, "2026-09-07"))
    }

    @Test
    fun `the average a day has the server's verdict, or none`() {
        assertEquals("On average 1.3 a day, within your usual", english.averageLine(month.perDay))
        assertEquals("Gemiddeld 1,3 per dag, binnen je gebruikelijke bereik", dutch.averageLine(month.perDay))
        assertEquals("On average 1.3 a day, above your usual", english.averageLine(month.perDay.copy(standing = GlanceStanding.ABOVE)))
        assertEquals("On average 1.3 a day", english.averageLine(month.perDay.copy(standing = null)))
        assertNull(english.averageLine(month.perDay.copy(value = null)))
    }

    @Test
    fun `without a count a period has its average a day and why`() {
        val third = HealthPeriod.parse(answer("third-month-30days"))
        assertNull(third.count)
        assertEquals(FigureText("1.4", "a day"), english.perDay(third.perDay))
        assertEquals("Not enough history for a usual yet", english.noCount(third.noCount!!))
        assertEquals("Nog te weinig dagen voor een oordeel", dutch.noCount(NoCount.TOO_FEW_DAYS))
    }

    @Test
    fun `an ECG result uses the website's words and adds no judgement`() {
        val ecg = day.latest.ecg!!
        assertEquals(EventLine("ECG", "Fri, Sep 4 · 19:33", "Inconclusive"), english.event(ecg))
        assertEquals(EventLine("ECG", "vr 4 sep · 19:33", "Niet eenduidig"), dutch.event(ecg))
        fun said(result: String?) = english.event(ecg.copy(result = result)).said
        assertEquals("Atrial fibrillation", said("ATRIAL_FIBRILLATION"))
        assertEquals("Normal sinus rhythm", said("NORMAL_SINUS_RHYTHM"))
        assertEquals("Inconclusive: high heart rate", said("INCONCLUSIVE_HIGH_HEART_RATE"))
        assertEquals("Inconclusive: low heart rate", said("INCONCLUSIVE_LOW_HEART_RATE"))
        assertEquals("Unreadable", said("UNREADABLE"))
        assertEquals("Not analysed", said("NOT_ANALYZED"))
        assertEquals("No result given", said("RESULT_CLASSIFICATION_UNSPECIFIED"))
        assertEquals("Result not recognised", said("A_LATER_RESULT"))
        assertEquals("Result not recognised", said(null))
        assertEquals("This is what your device recorded. Hælan does not assess it.", english.notAssessed("Hælan"))
    }

    @Test
    fun `a rhythm alert says over which hours it was`() {
        val alert = day.latest.rhythm!!
        assertEquals(EventLine("Irregular rhythm", "Thu, Sep 3 · 13:16 – 15:40", "Notification"), english.event(alert))
        assertEquals("Onregelmatig ritme" to "Melding", dutch.event(alert).let { it.name to it.said })
        // Ending on another day it says which, and without an end it has only its date.
        assertEquals("Thu, Sep 3 · 13:16 – Fri, Sep 4 01:40", english.event(alert.copy(endMs = alert.endMs!! + 10 * 3_600_000)).time)
        assertEquals("Thu, Sep 3", english.event(alert.copy(endMs = null, endOffset = null)).time)
    }

    @Test
    fun `nothing measured says so`() {
        assertEquals("No health readings yet today", english.nothing(today, today))
        assertEquals("No health readings on Sat, Sep 5", english.nothing("2026-09-05", today))
        assertEquals("Vandaag nog geen gezondheidsmetingen", dutch.nothing(today, today))
        assertEquals("No health readings for this period", english.nothing(month.header, today))
        assertEquals("Aug 8 – Sep 6 · No health readings for this period", english.nothing(month.header, "2026-09-07"))
    }
}
