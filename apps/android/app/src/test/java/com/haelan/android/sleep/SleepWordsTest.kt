package com.haelan.android.sleep

import com.haelan.android.app.Span
import com.haelan.android.glance.GlanceStanding
import com.haelan.android.pages.PeriodHeader
import com.haelan.android.ui.format.DUTCH
import com.haelan.android.ui.format.DUTCH_LOCALE
import com.haelan.android.ui.format.ENGLISH
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class SleepWordsTest {

    private val en = SleepWords(ENGLISH, ENGLISH, Locale.ENGLISH)
    private val nl = SleepWords(DUTCH, DUTCH, DUTCH_LOCALE)

    private val today = "2026-08-20"

    private fun night(name: String) = NightPage.parse(checkNotNull(javaClass.getResourceAsStream("/sleep/$name")).bufferedReader().use { it.readText() })

    @Test
    fun `only the night of today is last night`() {
        assertEquals("Last night", en.night(today, today))
        assertEquals("Afgelopen nacht", nl.night(today, today))
        assertEquals("Wed, Aug 19", en.night("2026-08-19", today))
        assertEquals("wo 19 aug", nl.night("2026-08-19", today))
        assertEquals("a stored night that is over by now", "Thu, Aug 20", en.night(today, null))
    }

    @Test
    fun `30 days before these names its dates`() {
        val these = PeriodHeader("2026-07-22", today, today, 30, partial = false)
        assertEquals("Average a night", en.period(these, Span.DAYS_30, today))
        assertEquals("Gemiddeld per nacht", nl.period(these, Span.DAYS_30, today))
        assertEquals("yesterday's copy, today", "Jul 22 – Aug 20 · Average a night", en.period(these, Span.DAYS_30, "2026-08-21"))
        assertEquals("a stored stretch that is over by now", "Jul 22 – Aug 20 · Average a night", en.period(these, Span.DAYS_30, null))
        val before = these.copy(from = "2026-06-22", to = "2026-07-21")
        assertEquals("Jun 22 – Jul 21 · Average a night", en.period(before, Span.DAYS_30, today))
        assertEquals("22 jun – 21 jul · Gemiddeld per nacht", nl.period(before, Span.DAYS_30, today))
        val year = these.copy(from = "2024-08-21", to = "2025-08-20")
        assertEquals("Aug 2024 – Aug 2025 · Average a night", en.period(year, Span.MONTHS_12, today))
    }

    @Test
    fun `the skin temperature is a difference, or the reading while there is no usual`() {
        val night = night("night.json")
        assertEquals("+0.3\u00A0°C", en.skinTemperature(night).toString())
        assertEquals("+0,3\u00A0°C", nl.skinTemperature(night).toString())
        assertEquals("33.8\u00A0°C", en.skinTemperature(night.copy(skinDifference = null)).toString())
        assertNull(en.skinTemperature(night("thin-night.json")))
    }

    @Test
    fun `a verdict is the server's, in the words of its unit`() {
        assertEquals("Below your usual", en.verdict(GlanceStanding.BELOW, "minutes"))
        assertEquals("Onder je gebruikelijke bereik", nl.verdict(GlanceStanding.BELOW, "minutes"))
        assertEquals("Earlier than your usual", en.verdict(GlanceStanding.BELOW, "minutes_from_local_midnight"))
        assertNull(en.verdict(null, "minutes"))
    }

    @Test
    fun `every figure that opens a chart has a name`() {
        val figures = listOf("asleep_minutes", "deep_minutes", "light_minutes", "rem_minutes", "awake_minutes", "efficiency", "respiratory_rate", "temperature", "bedtime_minutes", "waketime_minutes")
        for (figure in figures) for (words in listOf(en, nl)) assertTrue(figure, words.name("sleep_$figure").isNotEmpty())
        assertEquals("Bedtime", en.name("sleep_bedtime_minutes"))
        assertEquals("Ademhaling", nl.name("sleep_respiratory_rate"))
    }

    @Test
    fun `every text has its resource`() {
        for (key in SLEEP_STRING_IDS.keys) assertTrue(key, ENGLISH.has(key) && DUTCH.has(key))
    }
}
