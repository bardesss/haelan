package com.haelan.android.recovery

import com.haelan.android.app.Span
import com.haelan.android.glance.RecoveryBand
import com.haelan.android.glance.format.DUTCH_TEXT
import com.haelan.android.glance.format.ENGLISH_TEXT
import com.haelan.android.glance.format.MapStrings
import com.haelan.android.pages.PeriodHeader
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Locale

class RecoveryWordsTest {

    private val today = "2026-09-06"

    private val english = RecoveryWords(
        MapStrings(
            ENGLISH_TEXT + mapOf(
                "recovery_average" to "Average a day",
                "recovery_resting_heart_rate" to "Resting heart rate",
                "recovery_sleep_nights" to "Sleep over 7 nights",
                "recovery_sleep_week" to "Sleep this week",
                "recovery_breathing" to "Breathing",
                "frame_tab_sleep" to "Sleep",
            ),
        ),
        Locale.ENGLISH,
    )
    private val dutch = RecoveryWords(
        MapStrings(DUTCH_TEXT + mapOf("recovery_average" to "Gemiddeld per dag")), Locale.forLanguageTag("nl-NL"),
    )

    private fun day(name: String) = RecoveryDay.parse(recoveryFixture(name))

    @Test
    fun `yesterday's reading says it is yesterday's`() {
        assertEquals("Yesterday", english.day(day("yesterday").shownDay, today))
        assertEquals("Gisteren", dutch.day(day("yesterday").shownDay, today))
        assertEquals("Today", english.day(day("today").shownDay, today))
        assertEquals("Vandaag", dutch.day(day("two-days").shownDay, today))
        assertEquals("Thu, Sep 3", english.day(day("past-day").shownDay, today))
        // A stored day that is over by now: neither is known any more.
        assertEquals("Sun, Sep 6", english.day(day("today").shownDay, null))
        assertEquals("Sat, Sep 5", english.day(day("yesterday").shownDay, null))
    }

    @Test
    fun `no score says what is missing in the website's words`() {
        assertEquals("a stored day that is over by now", "Not enough readings to score.", english.verdict(day("two-days"), over = true))
        val unscored = day("two-days")
        assertEquals("Not enough readings to score yet.", english.verdict(unscored))
        assertEquals("Nog niet genoeg metingen om te scoren.", dutch.verdict(unscored))
        assertEquals("Not enough readings to score.", english.verdict(unscored.copy(finished = true)))
        assertEquals("Not scored", english.notScored)
        assertEquals("Score, not scored", english.ring(unscored))
    }

    @Test
    fun `a score has its verdict, and the ring its number`() {
        assertEquals("Well above your usual", english.verdict(day("today")))
        assertEquals("Boven gebruikelijk", dutch.verdict(day("yesterday")))
        assertEquals("Onder gebruikelijk", dutch.verdict(day("past-day")))
        assertEquals("Recovery index 84", english.ring(day("today")))
        assertEquals("Zoals gebruikelijk", dutch.verdict(day("yesterday").copy(band = RecoveryBand.USUAL)))
        assertEquals("Herstelindex 66", dutch.ring(day("yesterday")))
    }

    @Test
    fun `a score without a verdict claims none`() {
        val bare = day("today").copy(band = null)
        assertNull(english.verdict(bare))
        assertEquals("Recovery index 84", english.ring(bare))
    }

    @Test
    fun `the seven days are the last ones only up to today`() {
        assertEquals("Last 7 days", english.lastDays(today, today))
        assertEquals("De 7 dagen tot en met die dag", dutch.lastDays("2026-09-03", today))
        assertEquals("The 7 days up to that day", english.lastDays(today, null))
    }

    @Test
    fun `an average names its dates once they are past`() {
        val now = PeriodHeader("2026-08-08", today, today, daysSoFar = 30, partial = false)
        assertEquals("Average a day", english.average(now, Span.DAYS_30, today))
        assertEquals("yesterday's copy, today", "Aug 8 – Sep 6 · Average a day", english.average(now, Span.DAYS_30, "2026-09-07"))
        assertEquals("a stored period that is over by now", "Aug 8 – Sep 6 · Average a day", english.average(now, Span.DAYS_30, null))
        val past = now.copy(from = "2026-07-09", to = "2026-08-07")
        assertEquals("Jul 9 – Aug 7 · Average a day", english.average(past, Span.DAYS_30, today))
        assertEquals("9 jul – 7 aug · Gemiddeld per dag", dutch.average(past, Span.DAYS_30, today))
        assertEquals("Sep 2024 – Sep 2025 · Average a day", english.average(now.copy(from = "2024-09-07", to = "2025-09-06"), Span.MONTHS_12, today))
    }

    @Test
    fun `the figures have their names, and sleep is seven nights' on one day`() {
        assertEquals(
            listOf("HRV", "Resting heart rate", "Sleep this week", "Breathing"),
            RecoveryFigure.entries.map { english.nameOnDay(it, isToday = true) },
        )
        assertEquals("Sleep over 7 nights", english.nameOnDay(RecoveryFigure.SLEEP, isToday = false))
        assertEquals("Sleep over 7 nights", english.nameOnChart(RecoveryFigure.SLEEP))
        assertEquals("Sleep", english.name(RecoveryFigure.SLEEP))
    }
}
