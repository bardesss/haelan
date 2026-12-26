package com.haelan.android.recovery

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
        assertEquals("Yesterday", english.day(day("yesterday"), today))
        assertEquals("Gisteren", dutch.day(day("yesterday"), today))
        assertEquals("Today", english.day(day("today"), today))
        assertEquals("Vandaag", dutch.day(day("two-days"), today))
        assertEquals("Thu, Sep 3", english.day(day("past-day"), today))
    }

    @Test
    fun `no score says what is missing in the website's words`() {
        val unscored = day("two-days")
        assertEquals("Not enough readings to score yet.", english.verdict(unscored))
        assertEquals("Nog niet genoeg metingen om te scoren.", dutch.verdict(unscored))
        assertEquals("Not enough readings to score.", english.verdict(unscored.copy(finished = true)))
        assertEquals("Not scored", english.notScored)
        assertEquals("Score, not scored", english.ring(unscored))
    }

    @Test
    fun `a score has its verdict, and the ring says both`() {
        assertEquals("Well above your usual", english.verdict(day("today")))
        assertEquals("Boven gebruikelijk", dutch.verdict(day("yesterday")))
        assertEquals("Onder gebruikelijk", dutch.verdict(day("past-day")))
        assertEquals("Recovery index 84, Well above your usual", english.ring(day("today")))
        assertEquals("Herstelindex 66, Zoals gebruikelijk", dutch.ring(day("yesterday").copy(band = RecoveryBand.USUAL)))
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
    }

    @Test
    fun `an average names its dates once they are past`() {
        val now = PeriodHeader("2026-08-08", today, today, daysSoFar = 30, partial = false)
        assertEquals("Average a day", english.average(now))
        assertEquals("Average a day · Jul 9 – Aug 7", english.average(now.copy(from = "2026-07-09", to = "2026-08-07")))
        assertEquals("Gemiddeld per dag · 9 jul – 7 aug", dutch.average(now.copy(from = "2026-07-09", to = "2026-08-07")))
    }

    @Test
    fun `the figures have their names, and sleep is a week's on one day`() {
        assertEquals(
            listOf("HRV", "Resting heart rate", "Sleep this week", "Breathing"),
            RecoveryFigure.entries.map { english.name(it, oneDay = true) },
        )
        assertEquals("Sleep", english.name(RecoveryFigure.SLEEP, oneDay = false))
    }
}
